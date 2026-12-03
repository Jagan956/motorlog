import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createClient} from '@libsql/client';
import {openDatabase,openRemoteDatabase} from '../server/database.mjs';
import {enrol,decide,dashboard,requestRenewal,requestForReview,mayReadLinkedFile} from '../server/policies.mjs';
import {createFleet,invite,acceptInvite,linkVehicle,assign,listFleets} from '../server/fleets.mjs';
import {beginDraft,saveDraft,listDrafts} from '../server/drafts.mjs';
import {comparePeriods,expiryWatchlist,fleetAttention,coverSummary} from '../client/term-math.mjs';
import {reminder} from '../server/reminders.mjs';
import {createEvaluation,evaluateCase,scoreCase,reserveHoldout,totals} from '../server/evaluation.mjs';
import {readDocument} from '../server/documents.mjs';
import {reviewCounts} from '../server/learning.mjs';
import {searchPage,searchTerms} from '../server/policy-search.mjs';
import {pdf} from './document-fixture.mjs';

const anchor={page:1,box:[.15,.2,.2,.07]};
const period=(kind,starts,ends)=>({kind,starts,ends,evidence:{starts:anchor,ends:anchor}});
const checked=()=>({plate:'QA9999',number:'QA-1001',insurer:'Test Mutual',premium:'1250',starts:'2025-12-16',ends:'2026-12-15',docId:randomUUID()});
const status=n=>e=>e.status===n;
function memory(t) {const db=openDatabase(':memory:');t.after(()=>db.close());return db;}
async function account(db,name,role='customer') {
  const u={id:randomUUID(),email:randomUUID()+'@test.invalid',role,name};
  await db.run('INSERT INTO accounts VALUES(?,?,?,?,?)',u.id,u.email,u.name,u.role,1);return u;
}

test('Separate covers renew independently with their own evidence, calendar and gap checks',async t=>{
  const db=memory(t),owner=await account(db,'Owner'),staff=await account(db,'Reviewer','staff');
  const fields=checked(),od=period('own_damage',fields.starts,fields.ends),tp=period('third_party',fields.starts,'2030-12-15');
  const req=await enrol(db,owner,{...fields,periods:[od,tp]});
  await decide(db,staff,req.requestId,{status:'approved'});
  const renewed=await requestRenewal(db,owner,req.policyId);
  const next={...fields,number:'QA-1002',docId:randomUUID(),starts:'2026-12-17',ends:'2027-12-15',status:'approved'};
  const od2=period('own_damage',next.starts,next.ends);
  await assert.rejects(decide(db,staff,renewed.requestId,{...next,periods:[{...od2,starts:od.ends}]}),status(409));
  await assert.rejects(decide(db,staff,renewed.requestId,{...next,periods:[{...od2,evidence:{}}]}),status(400));
  await decide(db,staff,renewed.requestId,{...next,periods:[od2]});
  const [p]=await dashboard(db,owner),[newTerm,first]=p.terms;
  assert.deepEqual(first.periods.find(v=>v.kind==='third_party'),tp);
  assert.equal(comparePeriods([first],newTerm)[0].gap,1);
  assert.deepEqual(expiryWatchlist([p],'2026-12-03').map(r=>[r.days,r.period.kind]),[[12,'own_damage']]);
  const ics=await reminder(db,owner,first.id,'third_party');
  assert.match(ics,/DTSTART;VALUE=DATE:20301215/);assert.match(ics,/TRIGGER:-P7D/);assert.match(ics,/third_party@motorlog/);
  const add=await requestRenewal(db,owner,p.id);
  await decide(db,staff,add.requestId,{...next,docId:randomUUID(),periods:[period('custom-roadside-assistance',next.starts,next.ends)]});
  assert.equal((await dashboard(db,owner))[0].terms.length,3);
});

test('Old SQLite and libSQL stores migrate the original unique end-date constraint with their data intact',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'motorlog-legacy-'));t.after(()=>rmSync(folder,{recursive:true,force:true}));
  for(const remote of [false,true]){
    const path=join(folder,String(remote)+'.db'),old=new DatabaseSync(path);
    const oldSchema=readFileSync(new URL('../server/schema.sql',import.meta.url),'utf8').split('CREATE TABLE IF NOT EXISTS cover_periods')[0]
      .replace('UNIQUE(policy_id, doc_id)','UNIQUE(policy_id, ends), UNIQUE(policy_id, doc_id)');
    old.exec(oldSchema);
    const owner=randomUUID(),policy=randomUUID(),rid=randomUUID(),tid=randomUUID(),doc=randomUUID();
    old.prepare('INSERT INTO accounts VALUES(?,?,?,?,?)').run(owner,'owner@test.invalid','Owner','customer',10);
    old.prepare('INSERT INTO policies VALUES(?,?,?,?)').run(policy,owner,'QA1234',11);
    old.prepare("INSERT INTO requests(id,policy_id,kind,status,created_at,reviewer_id,decided_at) VALUES(?,?,'renewal','approved',11,?,12)").run(rid,policy,owner);
    old.prepare('INSERT INTO terms VALUES(?,?,?,?,?,?,?,?,?)').run(tid,policy,rid,'Stored insurer','Old1','2025-01-01','2025-12-31',200,doc);old.close();
    for(let i=0;i<2;i++){
      const db=remote?await openRemoteDatabase(createClient({url:'file:'+path})):openDatabase(path);
      assert.equal((await db.get('SELECT id FROM terms WHERE doc_id=?',doc)).id,tid);
      assert.doesNotMatch((await db.get("SELECT sql FROM sqlite_master WHERE name='terms'")).sql,/UNIQUE\(policy_id, ends\)/);
      assert.deepEqual(await db.all('PRAGMA foreign_key_check'),[]);await db.close();
    }
  }
});

test('An accepted draft survives restart, retries, stale edits and simultaneous submission',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'motorlog-resume-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'data.db');let db=openDatabase(path);
  const owner=await account(db,'Owner'),other=await account(db,'Other customer');
  const f=checked(),doc={_id:f.docId,analysis:{eligible:true,fields:{plate:f.plate}}};
  const d=await beginDraft(db,owner,randomUUID(),doc);
  assert.equal((await beginDraft(db,owner,randomUUID(),doc)).id,d.id);
  const v=await saveDraft(db,owner,d.id,1,f);
  await assert.rejects(saveDraft(db,owner,d.id,1,f),status(409));await db.close();db=openDatabase(path);
  t.after(()=>db.close());
  assert.equal((await listDrafts(db,owner))[0].fields.premium,'1250');assert.deepEqual(await listDrafts(db,other),[]);
  const payload={...f,draftId:d.id,revision:v.revision};
  const [a,b]=await Promise.all([enrol(db,owner,payload),enrol(db,owner,payload)]);
  assert.equal(a.requestId,b.requestId);
  assert.equal((await listDrafts(db,owner))[0].request_id,a.requestId);
  assert.equal((await dashboard(db,owner))[0].requests.length,1);
});

test('Two fleet workspaces isolate vehicles, attached certificates, reminders and review assignments',async t=>{
  const db=memory(t),manager=await account(db,'Manager'),reviewer=await account(db,'Fleet reviewer'),
    outsider=await account(db,'Other manager'),platform=await account(db,'Policy reviewer','staff');
  const a=await createFleet(db,manager,'Fleet A'),b=await createFleet(db,outsider,'Fleet B');
  const f=checked(),req=await enrol(db,manager,f);
  await linkVehicle(db,manager,a.id,req.policyId);
  await invite(db,manager,a.id,reviewer.email);
  assert.equal((await listFleets(db,reviewer)).invitations[0].id,a.id);
  await assert.rejects(acceptInvite(db,outsider,a.id),status(404));await acceptInvite(db,reviewer,a.id);
  assert.equal((await dashboard(db,reviewer))[0].id,req.policyId);
  for(const user of [outsider,platform]){
    assert.deepEqual(await dashboard(db,user),[]);
    assert.equal(await mayReadLinkedFile(db,user,f.docId),false);
    await assert.rejects(requestForReview(db,user,req.requestId),status(404));
  }
  await assert.rejects(linkVehicle(db,outsider,b.id,req.policyId),status(404));
  await assert.rejects(assign(db,manager,a.id,req.requestId,outsider.id),status(400));
  await assert.rejects(assign(db,reviewer,a.id,req.requestId,reviewer.id),status(403));
  await assign(db,manager,a.id,req.requestId,reviewer.id);await decide(db,reviewer,req.requestId,{status:'approved'});
  const [p]=await dashboard(db,manager);assert.equal(p.requests[0].reviewer,reviewer.name);
  assert.equal(await mayReadLinkedFile(db,reviewer,f.docId),true);
  await assert.rejects(reminder(db,outsider,p.terms[0].id),status(404));
  const renewal=await requestRenewal(db,manager,p.id);await assign(db,manager,a.id,renewal.requestId,reviewer.id);
  assert.equal((await dashboard(db,reviewer))[0].requests[0].canReview,true);
});

test('Private evaluation keeps partitions disjoint, counts failure cases and excludes documents from reports',async t=>{
  const db=memory(t),files={find:()=>({toArray:async()=>[]})};
  const set=[Buffer.from('isolated positive'),Buffer.from('isolated marksheet')],truth=checked();
  const {id}=await createEvaluation(db,{title:'Private holdout',partition:'holdout'});
  const dev=await createEvaluation(db,{title:'Development',partition:'development'});
  for(const bytes of set) await reserveHoldout(db,files,bytes);
  await assert.rejects(evaluateCase(db,dev.id,set[1],'marksheet',{},async()=>({eligible:true})),status(409));
  await evaluateCase(db,id,set[0],'policy',truth,async()=>({eligible:false,fields:{}}));
  await evaluateCase(db,id,set[1],'marksheet',{},async()=>({eligible:true,fields:{}}));
  await assert.rejects(evaluateCase(db,id,set[0],'policy',truth,async()=>({eligible:true})),status(409));
  await assert.rejects(totals(db,id,true),status(404));await db.run('UPDATE evaluation_runs SET published_at=12 WHERE id=?',id);
  const r=await totals(db,id,true);
  assert.deepEqual([r.sampleSize,r.rejectedPolicies,r.acceptedMarksheets,r.fields.number.missing],[2,1,1,1]);
  assert.ok(!JSON.stringify(r).includes(truth.plate));assert.ok(!JSON.stringify(r).includes(createHash('sha256').update(set[0]).digest('hex')));
  await assert.rejects(evaluateCase(db,id,set[1],'marksheet',{},async()=>({eligible:true})),status(409));
});

test('Evaluation distinguishes a useful review hint from a false alarm',()=>{
  const truth=checked(), model=['correct','corrected'].map((outcome,i)=>({field:'number',method:'ocr',confidence:i?'low':'high',shape:'punctuated',outcome,n:i?5:7}));
  const analysis={eligible:true,fields:{...truth,number:'QA-1007'},anchors:{number:{method:'OCR',confidence:62}}};
  assert.equal(scoreCase(analysis,model,'policy',truth).number.caught,1);
  const scored=scoreCase(analysis,model,'policy',{...truth,number:'QA-1007'});assert.equal(scored.number.hinted,1);assert.equal(scored.number.caught,0);
});

test('Cover dates and natural-language results point to printed text, including a page beyond classification',async()=>{
  const bytes=pdf([['Two Wheeler Certificate of Motor Insurance','Insurer: QA Mutual','Policy No: QA-1001','Vehicle Registration: AP39AB1234',
    'Own damage: 16/12/2025 to 15/12/2026','Third party: 16/12/2025 to 15/12/2030','Total premium: INR 1250'],
    ['Information for the policyholder.'],['Issuer contact information.'],['Loss resulting from theft is subject to the printed conditions.']]);
  const doc=await readDocument(bytes);
  assert.equal(doc.periods.length,2);assert.equal(doc.periods[1].ends,'2030-12-15');
  assert.equal(doc.periods[0].evidence.starts.page,1);
  const page=await readDocument(bytes,4,true), hits=searchPage(page,searchTerms('Where does my policy mention theft?'));
  assert.equal(hits[0].page,4);assert.match(hits[0].text,/theft/);assert.ok(hits[0].box[2]>0);
  assert.deepEqual(searchPage(page,searchTerms('Where is the deductible?')),[]);
  const scan=await readDocument(bytes,4);
  const hit=searchPage(await readDocument(scan,1,true),searchTerms('Am I covered if my bike is stolen?'))[0];assert.equal(hit.page,1);
});

test('Later live reviews of a reserved case stay out of training and held-out files cannot enter development',async t=>{
  const db=memory(t),owner=await account(db,'Owner'),staff=await account(db,'Staff','staff'),fields=checked();
  const bytes=Buffer.from('isolated held-out policy'),hash=createHash('sha256').update(bytes).digest('hex');
  const files={find:()=>({toArray:async()=>[]})};
  await reserveHoldout(db,files,bytes);
  const request=await enrol(db,owner,fields);
  const certificate={_id:fields.docId,fingerprint:hash,analysis:{eligible:true,version:2,fields,anchors:{},methods:['PDF text']}};
  await decide(db,staff,request.requestId,{...fields,status:'approved',reviewed:true,lastMessageId:0},certificate);
  assert.ok((await reviewCounts(db)).length>0);assert.deepEqual(await reviewCounts(db,true),[]);
  await reserveHoldout(db,files,bytes);
  const next=await createEvaluation(db,{partition:'holdout',title:'Reserved cases'});
  assert.deepEqual(JSON.parse((await db.get('SELECT model FROM evaluation_runs WHERE id=?',next.id)).model),[]);
});

test('A fleet still sees an expired own-damage period while third-party cover is active',()=>{
  const covers=[period('own_damage','2025-12-16','2026-12-15'),period('third_party','2025-12-16','2030-12-15')];
  const record={plate:'QA1234',terms:[{id:'first',periods:covers}]};
  assert.deepEqual(fleetAttention([record],'2026-12-20').map(r=>[r.period.kind,r.days]),[['own_damage',-5]]);
  const states=coverSummary(record.terms,'2026-12-20');
  assert.equal(states.find(p=>p.kind==='own_damage').status,'Expired 5 days ago');
  assert.equal(states.find(p=>p.kind==='third_party').active,true);
});
