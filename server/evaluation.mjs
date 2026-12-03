import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {clean,requireValue,uuid} from './validation.mjs';
import {comparable,reviewCounts,reviewFields,reviewHints} from './learning.mjs';
import {mediaType} from './documents.mjs';

const algorithmHash=createHash('sha256')
  .update(readFileSync(new URL('../worker/read_policy.py',import.meta.url)))
  .update(readFileSync(new URL('./learning.mjs',import.meta.url))).digest('hex').slice(0,12);
const readerVersion='MotorLog reader 2 · '+algorithmHash;
const fingerprint=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function reserveHoldout(db,files,bytes) {
  const hash=fingerprint(bytes);
  const docs=await files.find({fingerprint:hash},{projection:{_id:1}}).toArray();
  await db.transaction(async tx=>{
    const used=await tx.get('SELECT partition FROM evaluation_sets WHERE fingerprint=?',hash);
    if(used?.partition==='holdout')return;
    requireValue(!used,409,'This document already belongs to the development set.');
    requireValue(!await tx.get('SELECT 1 FROM review_fingerprints WHERE fingerprint=?',hash),409,'Choose a document outside the staff training history.');
    for(const {_id} of docs) {
      const trained=await tx.get('SELECT 1 FROM terms t JOIN ocr_reviews o ON o.request_id=t.request_id WHERE t.doc_id=? LIMIT 1',_id);
      requireValue(!trained,409,'This document already contributed to a staff review.');
    }
    await tx.run("INSERT OR IGNORE INTO evaluation_sets VALUES(?,'holdout')",hash);
  });
}
export async function createEvaluation(db,input) {
  const title=clean(input.title,'evaluation name',2,80), part=input.partition;
  requireValue(['holdout','development'].includes(part),400,'Choose an evaluation set.');
  const id=randomUUID();
  await db.transaction(async tx=>{
    const model=await reviewCounts(tx,true);
    await tx.run('INSERT INTO evaluation_runs VALUES(?,?,?,?,?,?,NULL)',id,title,part,JSON.stringify(model),readerVersion,Date.now());
  });
  return {id};
}
const emptyCounts=()=>({checked:0,correct:0,corrected:0,missing:0,hinted:0,caught:0});
export function scoreCase(analysis,model,label,truth) {
  requireValue(['policy','marksheet','other'].includes(label),400,'Choose the checked document type.');
  const fields={};
  if(label==='policy') {
    const hints=new Set(reviewHints(model,analysis).map(h=>h.field));
    for(const key of reviewFields) {
      if(truth?.[key]==null || truth[key]==='')continue;
      const expected=clean(truth[key],'checked '+key,1,170);
      const suggested=analysis.fields?.[key];
      const correct=Boolean(suggested) && comparable(key,suggested)===comparable(key,expected);
      const hinted=hints.has(key);
      fields[key]={checked:1,correct:+correct,corrected:+(Boolean(suggested)&&!correct),missing:+!suggested,hinted:+hinted,caught:+(hinted&&!correct)};
    }
  }
  return fields;
}
export async function evaluateCase(db,id,bytes,label,truth,read) {
  const run=await db.get('SELECT * FROM evaluation_runs WHERE id=?',uuid(id));
  requireValue(run,404,'Evaluation unavailable.');
  requireValue(run.reader_version===readerVersion,409,'The reader version changed. Start a new evaluation for this version.');
  requireValue(!run.published_at,409,'Published results are closed. Start another evaluation.');
  const hash=fingerprint(bytes);
  async function checkSet(tx) {
    const part=await tx.get('SELECT partition FROM evaluation_sets WHERE fingerprint=?',hash);
    requireValue(run.partition==='holdout' ? part?.partition==='holdout' : part?.partition!=='holdout',409,
      run.partition==='holdout'?'Reserve this document in the held-out set first.':'A held-out document cannot enter development.');
    requireValue(!await tx.get('SELECT 1 FROM evaluation_cases WHERE run_id=? AND fingerprint=?',id,hash),409,'This file was already counted in this run.');
  }
  await checkSet(db);
  let analysis;
  try{analysis=await read(bytes);}
  catch(err){if(err.status!==422) throw err; analysis={eligible:false,fields:{}};}
  const fields=scoreCase(analysis,JSON.parse(run.model),label,truth);
  await db.transaction(async tx=>{
    await checkSet(tx);
    requireValue(!(await tx.get('SELECT published_at FROM evaluation_runs WHERE id=?',id)).published_at,409,'This run is closed.');
    await tx.run('INSERT OR IGNORE INTO evaluation_sets VALUES(?,?)',hash,run.partition);
    await tx.run('INSERT INTO evaluation_cases VALUES(?,?,?,?,?)',id,hash,label,+analysis.eligible,JSON.stringify(fields));
  });
}
export async function totals(db,id,published=false) {
  const run=await db.get('SELECT partition,reader_version,created_at,published_at FROM evaluation_runs WHERE id=?',uuid(id));
  requireValue(run && (!published || run.published_at),404,'Report unavailable.');
  const rows=await db.all('SELECT label,accepted,field_counts FROM evaluation_cases WHERE run_id=?',id);
  const result={...run,sampleSize:rows.length,policies:0,rejectedPolicies:0,marksheets:0,acceptedMarksheets:0,
    other:0,acceptedOther:0,fields:Object.fromEntries(reviewFields.map(k=>[k,emptyCounts()]))};
  for(const row of rows) {
    if(row.label==='policy'){result.policies++;result.rejectedPolicies+=1-row.accepted;}
    if(row.label==='marksheet'){result.marksheets++;result.acceptedMarksheets+=row.accepted;}
    if(row.label==='other'){result.other++;result.acceptedOther+=row.accepted;}
    for(const [key,counts] of Object.entries(JSON.parse(row.field_counts))) {
      for(const metric of Object.keys(counts)) result.fields[key][metric]+=counts[metric];
    }
  }
  return result;
}
export function evaluationRoutes(app,auth,db,files,express,reader,throttle) {
  const root='/api/evaluations';
  function staff(req,res,next){requireValue(req.user.role==='staff',403,'Staff access required.');next();}
  const upload=express.raw({type:'multipart/form-data',limit:6*1024*1024+32768});
  async function privateFile(req) {
    let form;
    try {form=await new Response(req.body,{headers:{'Content-Type':req.get('Content-Type')}}).formData();}
    catch {requireValue(false,400,'Choose a file and submit the evaluation form again.');}
    const file=form.get('file');
    requireValue(form.get('permission')==='yes',400,'Confirm you have permission to test this document.');
    requireValue(file && typeof file.arrayBuffer==='function' && file.size && file.size<=6*1024*1024,400,'Choose a file up to 6 MiB.');
    const bytes=Buffer.from(await file.arrayBuffer()); mediaType(bytes); return {form,bytes};
  }
  app.get(root,auth,staff,async(req,res)=>res.json(await db.all('SELECT id,title,partition,created_at,published_at FROM evaluation_runs ORDER BY created_at DESC')));
  app.post(root,auth,staff,async(req,res)=>res.status(201).json(await createEvaluation(db,req.body)));
  app.post(root+'/holdout',auth,staff,throttle,upload,async(req,res)=>{
    const {bytes}=await privateFile(req); await reserveHoldout(db,files,bytes);res.sendStatus(204);
  });
  app.get(root+'/:id/published',async(req,res)=>res.json(await totals(db,req.params.id,true)));
  app.get(root+'/:id',auth,staff,async(req,res)=>res.json(await totals(db,req.params.id)));
  app.post(root+'/:id/cases',auth,staff,throttle,upload,async(req,res)=>{
    const {form,bytes}=await privateFile(req);
    const answers=Object.fromEntries(reviewFields.map(k=>[k,form.get(k)]));
    await evaluateCase(db,req.params.id,bytes,form.get('label'),answers,reader.read);
    res.json(await totals(db,req.params.id));
  });
  app.post(root+'/:id/publish',auth,staff,async(req,res)=>{
    const id=uuid(req.params.id);
    await db.transaction(async tx=>{
      const run=await tx.get('SELECT partition FROM evaluation_runs WHERE id=?',id);
      requireValue(run?.partition==='holdout',400,'Choose a held-out evaluation to publish.');
      requireValue(await tx.get('SELECT 1 FROM evaluation_cases WHERE run_id=?',id),409,'Evaluate at least one real document first.');
      await tx.run('UPDATE evaluation_runs SET published_at=COALESCE(published_at,?) WHERE id=?',Date.now(),id);
    });
    res.json(await totals(db,id,true));
  });
}
