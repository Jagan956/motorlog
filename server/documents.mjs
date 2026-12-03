import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requireValue, Problem, uuid } from './validation.mjs';
import { mayReadLinkedFile, linkedDocuments } from './policies.mjs';
import { reviewCounts, reviewHints } from './learning.mjs';

import {beginDraft,listDrafts,saveDraft} from './drafts.mjs';
import {searchTerms,searchPage} from './policy-search.mjs';

const script = fileURLToPath(new URL('../worker/read_policy.py', import.meta.url));
const version = 2;
export async function documentStore(uri) {
  const { MongoClient } = await import('mongodb');
  const client = new MongoClient(uri,{ serverSelectionTimeoutMS:5000, promoteBuffers:true });
  try {
    await client.connect();
    const database = client.db('motorlog');
    const files = database.collection('documents');
    await files.createIndex({ owner:1, createdAt:-1 });
    await files.createIndex({ owner:1, fingerprint:1 },{unique:true});
    const pages=database.collection('certificate_pages');
    await pages.createIndex({docId:1,page:1},{unique:true});
    return { client, files, pages, ping: () => database.command({ping:1}) };
  } catch (error) { await client.close(); throw error; }
}
export const types = { 'application/pdf':'pdf', 'image/jpeg':'jpg', 'image/png':'png' };
export function mediaType(buffer) {
  if (buffer.subarray(0,5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'image/png';
  if (buffer.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))) return 'image/jpeg';
  throw new Problem(415,'Upload a PDF, PNG or JPEG.');
}

export async function readDocument(buffer, page, index=false) {
  const args = page ? [index?'--index-page':'--preview',String(page)] : [];
  const data = await new Promise((resolve,reject) => {
    const child = spawn(process.env.PYTHON_BIN || 'python3',['-I',script,...args],{stdio:['pipe','pipe','ignore']});
    let size = 0, stopped = false;
    const parts = [];
    const stop = () => { stopped = true; child.kill('SIGKILL'); };
    const timer = setTimeout(stop,page && !index ? 20_000 : 65_000);
    child.stdout.on('data',chunk => {
      size += chunk.length;
      if (size > (page ? 3*1024*1024 : 32_768)) stop();
      else parts.push(chunk);
    });
    child.once('error',() => { clearTimeout(timer); reject(new Problem(503,'The document reader is unavailable.')); });
    child.once('close',code => {
      clearTimeout(timer);
      if (code || stopped) return reject(new Problem(page && code === 1 ? 422 : 503,
        page ? 'This page could not be displayed.' : 'The reader stopped. Try a clearer image of the policy summary.'));
      resolve(Buffer.concat(parts));
    });
    child.stdin.on('error',() => {});
    child.stdin.end(buffer);
  });
  if (page && !index) return data;
  let result;
  try { result = JSON.parse(data.toString('utf8')); }
  catch { throw new Problem(503,'The document reader returned an unreadable result.'); }
  if (result.error) throw new Problem(result.service ? 503 : 422,result.error);
  if(index) {
    requireValue(result.page===page && Array.isArray(result.lines),503,'Page text unavailable.');
    return result;
  }
  requireValue(result.version === version && typeof result.eligible === 'boolean',503,'Please retry the document reader.');
  return result;
}

const publicDoc = d => ({id:d._id,filename:d.filename,createdAt:d.createdAt,mime:d.mime,analysis:d.analysis});
const mustQualify = d => requireValue(d.analysis?.eligible === true,422,d.analysis?.message || 'Choose a motor insurance certificate.');
const notDeleting = async (db,id,owner) => requireValue(!await db.get('SELECT 1 FROM document_deletions WHERE doc_id=? AND owner_id=?',id,owner),
  409,'This upload has been removed. Choose another certificate.');

export function documentRoutes(app, auth, db, files, express, throttle, maxReaders = 2, pages) {
  let active = 0;
  const waitingPages = [];
  async function read(bytes, page,index=false) {
    if (active < maxReaders) active++;
    else {
      requireValue(page && waitingPages.length < 3,429,'The document reader is busy. Try again shortly.');
      await new Promise(resolve=>waitingPages.push(resolve));
    }
    try { return await readDocument(bytes,page,index); }
    finally {
      const next = waitingPages.shift();
      if (next) next();
      else active--;
    }
  }
  async function access(user, documentId, allowLinked) {
    const id = uuid(documentId);
    await notDeleting(db,id,user.id);
    const linked = allowLinked && await mayReadLinkedFile(db,user,id);
    return linked ? {_id:id} : {_id:id,owner:user.id};
  }
  async function load(user, id, allowLinked) {
    const query = await access(user,id,allowLinked);
    const doc = await files.findOne(query,{projection:{bytes:0}});
    requireValue(doc,404,'Document unavailable.');
    if (doc.analysis?.version !== version || (doc.analysis.eligible && !Array.isArray(doc.analysis.periods))) {
      const file = await files.findOne(query,{projection:{bytes:1}});
      requireValue(file,404,'Document unavailable.');
      try { doc.analysis = await read(file.bytes); }
      catch (error) {
        if (error.status !== 422) throw error;
        doc.analysis = {version,eligible:false,fields:{},anchors:{},pageCount:1,message:error.message};
      }
      await files.updateOne(query,{$set:{analysis:doc.analysis}});
    }
    return doc;
  }
  async function eligible(user,id,allowLinked = false) {
    const doc = await load(user,id,allowLinked);
    mustQualify(doc);
    return doc;
  }
  async function attachDraft(user,doc,key) {
    const draft=await beginDraft(db,user,key,doc);
    await files.updateOne({_id:doc._id,owner:user.id},{$pull:{draftStarts:key}});
    return draft;
  }
  app.get('/api/drafts',auth,async(req,res)=>{
    const pending=await files.find({owner:req.user.id,'draftStarts.0':{$exists:true}},{projection:{bytes:0}}).toArray();
    for(const doc of pending) for(const key of doc.draftStarts) {
      const removed=await db.get('SELECT 1 FROM document_deletions WHERE doc_id=?',doc._id);
      if(!removed) await attachDraft(req.user,doc,key);
    }
    res.json(await listDrafts(db,req.user));
  });
  app.post('/api/drafts',auth,async(req,res)=>{
    const doc=await eligible(req.user,req.body.docId);
    res.json(await beginDraft(db,req.user,req.body.id,doc));
  });
  app.put('/api/drafts/:id',auth,async(req,res)=>res.json(await saveDraft(db,req.user,req.params.id,req.body.revision,req.body.fields)));
  app.get('/api/documents',auth,async (req,res) => {
    const docs = await files.find({owner:req.user.id},{projection:{bytes:0}}).sort({createdAt:-1}).toArray();
    const linked = new Set();
    for (let start=0;start<docs.length;start+=100) {
      const ids = docs.slice(start,start+100).map(d=>d._id);
      const used = await db.all('SELECT DISTINCT doc_id FROM ('+linkedDocuments+') WHERE doc_id IN ('+
        ids.map(()=>'?').join(',')+')',...ids);
      for (const row of used) linked.add(row.doc_id);
    }
    const removed = await db.all('SELECT doc_id FROM document_deletions WHERE owner_id=?',req.user.id);
    const deleting = new Set(removed.map(x=>x.doc_id));
    res.json(docs.map(d=>({...publicDoc(d),inUse:linked.has(d._id),removalPending:deleting.has(d._id)})));
  });
  app.post('/api/documents',auth,throttle,express.raw({type:Object.keys(types),limit:'6mb',inflate:false}),async (req,res) => {
    requireValue(Buffer.isBuffer(req.body) && req.body.length,415,'Choose a PDF, PNG or JPEG of up to 6 MiB.');
    const mime = mediaType(req.body);
    requireValue(mime === req.get('Content-Type')?.split(';')[0],415,'The file contents and file type differ.');
    const fingerprint = createHash('sha256').update(req.body).digest('hex');
    const identity = {owner:req.user.id,fingerprint};
    const draftKey=req.get('X-Policy-Draft');
    if(draftKey) { uuid(draftKey); requireValue(req.user.role==='customer',403,'Customer access required.'); }
    async function respond(doc,created=false) {
      const result=publicDoc(doc);
      if(draftKey) {
        if(!created) await files.updateOne({_id:doc._id,owner:req.user.id},{$addToSet:{draftStarts:draftKey}});
        result.draft=await attachDraft(req.user,doc,draftKey);
      }
      res.status(created?201:200).json(result);
    }
    const saved = await files.findOne(identity,{projection:{_id:1}});
    if (saved) return respond(await eligible(req.user,saved._id));
    const analysis = await read(req.body);
    mustQualify({analysis});
    let name;
    try { name = decodeURIComponent(req.get('X-File-Name') || 'certificate'); } catch { name = 'certificate'; }
    const filename = name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g,'').slice(0,120) || 'certificate';
    const doc = {_id:randomUUID(),...identity,filename,mime,createdAt:new Date(),bytes:req.body,analysis,...(draftKey?{draftStarts:[draftKey]}:{})};
    try { await files.insertOne(doc); }
    catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await files.findOne(identity,{projection:{_id:1}});
      requireValue(existing,409,'The upload changed. Please retry.');
      return respond(await eligible(req.user,existing._id));
    }
    await respond(doc,true);
  });
  app.get('/api/documents/:id',auth,async (req,res) => {
    const doc = await load(req.user,req.params.id,true);
    const result = publicDoc(doc);
    if(doc.analysis.eligible && (req.user.role==='staff' || await db.get('SELECT 1 FROM fleet_members WHERE user_id=? LIMIT 1',req.user.id)))
      result.hints=reviewHints(await reviewCounts(db,true),doc.analysis);
    res.json(result);
  });
  app.get('/api/documents/:id/preview/:page',auth,async (req,res) => {
    const query = await access(req.user,req.params.id,true);
    const file = await files.findOne(query,{projection:{bytes:1,'analysis.pageCount':1}});
    requireValue(file,404,'Document unavailable.');
    const page = Number(req.params.page);
    requireValue(Number.isSafeInteger(page) && page >= 1 && page <= (file.analysis?.pageCount || 1),404,'Page unavailable.');
    const jpeg = await read(file.bytes,page);
    res.type('image/jpeg').send(jpeg);
  });
  app.post('/api/documents/:id/search',auth,async(req,res)=>{
    const doc=await eligible(req.user,req.params.id,true);
    const page=req.body?.page ?? 1, terms=searchTerms(req.body?.question);
    requireValue(terms.length,400,'Enter a detail to find, such as theft, premium or deductible.');
    requireValue(Number.isSafeInteger(page) && page>=1 && page<=doc.analysis.pageCount,400,'Choose a page in this certificate.');
    const key={docId:doc._id,page};
    let index=pages && await pages.findOne(key,{projection:{_id:0}});
    if(!index) {
      const file=await files.findOne({_id:doc._id},{projection:{bytes:1}});
      requireValue(file,404,'Document unavailable.');
      index=await read(file.bytes,page,true);
      if(pages) {
        try {await pages.updateOne(key,{$setOnInsert:{...key,...index}},{upsert:true});}
        catch(err){if(err.code!==11000) throw err;}
        if(await db.get('SELECT 1 FROM document_deletions WHERE doc_id=?',doc._id)) {
          await pages.deleteMany({docId:doc._id}); throw new Problem(404,'Document unavailable.');
        }
      }
    }
    res.json({hits:searchPage(index,terms),truncated:index.truncated,page,total:doc.analysis.pageCount});
  });
  app.get('/api/documents/:id/file',auth,async (req,res) => {
    const query = await access(req.user,req.params.id,true);
    const file = await files.findOne(query,{projection:{bytes:1,mime:1}});
    requireValue(file,404,'Document unavailable.');
    res.attachment('certificate-'+query._id+'.'+types[file.mime]).type(file.mime).send(Buffer.from(file.bytes));
  });
  app.delete('/api/documents/:id',auth,async (req,res) => {
    const id = uuid(req.params.id);
    const owned = await files.findOne({_id:id,owner:req.user.id},{projection:{_id:1}});
    const previous = await db.get('SELECT owner_id FROM document_deletions WHERE doc_id=?',id);
    requireValue(owned || previous?.owner_id === req.user.id,404,'Document unavailable.');
    // Commit the tombstone before removing bytes. A concurrent attachment checks the
    // same SQL database inside its write transaction. A failed Mongo delete is retriable.
    await db.transaction(async tx=>{
      const linked = await tx.get('SELECT 1 FROM ('+linkedDocuments+') WHERE doc_id=? LIMIT 1',id);
      requireValue(!linked,409,'This certificate is attached to a request or policy and must stay in its history.');
      await tx.run('INSERT OR IGNORE INTO document_deletions(doc_id,owner_id) VALUES(?,?)',id,req.user.id);
    });
    await db.run('DELETE FROM policy_drafts WHERE doc_id=? AND request_id IS NULL',id);
    if(pages) await pages.deleteMany({docId:id});
    await files.deleteOne({_id:id,owner:req.user.id});
    res.sendStatus(204);
  });
  return {eligible,read};
}
export async function requireNewCertificate(files, db, file, policyId) {
  const prior = (await db.all('SELECT doc_id FROM terms WHERE policy_id=?',policyId)).map(r=>r.doc_id);
  const duplicate = await files.findOne({_id:{$in:prior},fingerprint:file.fingerprint},{projection:{_id:1}});
  requireValue(!duplicate,409,'This is a copy of an earlier certificate. Attach the newly issued renewal.');
}
