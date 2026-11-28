import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requireValue, Problem, uuid } from './validation.mjs';
import { mayReadLinkedFile } from './policies.mjs';

const script = fileURLToPath(new URL('../worker/read_policy.py', import.meta.url));
export async function documentStore(uri) {
  const { MongoClient } = await import('mongodb');
  const client = new MongoClient(uri,{ serverSelectionTimeoutMS:5000, promoteBuffers:true });
  try {
    await client.connect();
    const database = client.db('motorlog');
    const files = database.collection('documents');
    await files.createIndex({ owner:1, createdAt:-1 });
    await files.createIndex({ owner:1, fingerprint:1 },{unique:true});
    return { client, files, ping: () => database.command({ping:1}) };
  } catch (error) { await client.close(); throw error; }
}
export const types = { 'application/pdf':'pdf', 'image/jpeg':'jpg', 'image/png':'png' };
export function mediaType(buffer) {
  if (buffer.subarray(0,5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'image/png';
  if (buffer.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))) return 'image/jpeg';
  throw new Problem(415,'Upload a PDF, PNG or JPEG.');
}
export function readDocument(buffer) {
  return new Promise((resolve,reject) => {
    const child = spawn(process.env.PYTHON_BIN || 'python3',['-I',script],{ stdio:['pipe','pipe','ignore'] });
    let out = '', stopped = false;
    const stop = () => { stopped = true; child.kill('SIGKILL'); };
    const timer = setTimeout(stop,55_000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk => { out += chunk; if (out.length > 32_768) stop(); });
    child.once('error',() => { clearTimeout(timer); reject(new Problem(503,'The document reader is unavailable.')); });
    child.once('close',code => {
      clearTimeout(timer);
      if (code !== 0 || stopped) return reject(new Problem(503,'The document reader stopped. Retry with a clearer, smaller page.'));
      try {
        const value = JSON.parse(out);
        if (value.error) throw new Problem(value.service ? 503 : 422, value.error);
        resolve(value);
      } catch (error) {
        reject(error instanceof Problem ? error : new Problem(503,'The document reader returned an unreadable result.'));
      }
    });
    child.stdin.on('error',() => {}); // Worker exit is handled by the close event.
    child.stdin.end(buffer);
  });
}
const publicDoc = d => ({ id:d._id, filename:d.filename, createdAt:d.createdAt, analysis:d.analysis });
export function documentRoutes(app, auth, db, files, express, throttle, maxReaders = 2) {
  let active = 0;
  app.get('/api/documents',auth,async (req,res) => {
    const docs = await files.find({owner:req.user.id},{projection:{bytes:0}}).sort({createdAt:-1}).toArray();
    res.json(docs.map(publicDoc));
  });
  app.post('/api/documents',auth,throttle,express.raw({type:Object.keys(types),limit:'6mb',inflate:false}),async (req,res) => {
    requireValue(Buffer.isBuffer(req.body) && req.body.length,415,'Choose a PDF, PNG or JPEG of up to 6 MiB.');
    const mime = mediaType(req.body);
    requireValue(mime === req.get('Content-Type')?.split(';')[0],415,'The file contents and file type differ.');
    const fingerprint = createHash('sha256').update(req.body).digest('hex');
    const identity = {owner:req.user.id,fingerprint};
    const saved = await files.findOne(identity,{projection:{bytes:0}});
    if (saved) return res.json(publicDoc(saved));
    requireValue(active < maxReaders,429,'The document reader is busy. Please try again shortly.');
    active++;
    try {
      let name;
      try { name = decodeURIComponent(req.get('X-File-Name') || 'certificate'); } catch { name = 'certificate'; }
      const filename = name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g,'').slice(0,120) || 'certificate';
      const analysis = await readDocument(req.body);
      const doc = { _id:randomUUID(), ...identity, filename, mime, createdAt:new Date(), bytes:req.body, analysis };
      try { await files.insertOne(doc); }
      catch (error) {
        if (error.code !== 11000) throw error;
        const existing = await files.findOne(identity,{projection:{bytes:0}});
        if (!existing) throw error;
        return res.json(publicDoc(existing));
      }
      res.status(201).json(publicDoc(doc));
    } finally { active--; }
  });
  app.get('/api/documents/:id/file',auth,async (req,res) => {
    const id = uuid(req.params.id);
    const query = await mayReadLinkedFile(db,req.user,id) ? {_id:id} : {_id:id,owner:req.user.id};
    const file = await files.findOne(query,{projection:{bytes:1,mime:1}});
    requireValue(file,404,'Document unavailable.');
    res.set('Content-Disposition','attachment; filename="certificate-' + id + '.' + types[file.mime] + '"');
    res.type(file.mime).send(Buffer.from(file.bytes));
  });
}
export async function requireOwned(files, user, id) {
  const file = await files.findOne({_id:uuid(id),owner:user.id},{projection:{fingerprint:1}});
  requireValue(file,404,'Choose a saved document from your own account.');
  return file;
}
export async function requireNewCertificate(files, db, user, docId, policyId) {
  const file = await requireOwned(files,user,docId);
  const previous = await db.all('SELECT doc_id FROM terms WHERE policy_id=?',policyId);
  const prior = previous.map(row=>row.doc_id);
  const duplicate = await files.findOne({_id:{$in:prior},fingerprint:file.fingerprint},{projection:{_id:1}});
  requireValue(!duplicate,409,'This is a copy of an earlier certificate. Attach the newly issued renewal.');
}
