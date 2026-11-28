import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { openDatabase, addStaff } from '../server/database.mjs';
import { startChallenge, verifyChallenge, sessionUser, limit, sweepAuth } from '../server/otp-store.mjs';
import { enrol, requestRenewal, decide, dashboard, mayReadLinkedFile } from '../server/policies.mjs';
import { termFields } from '../server/validation.mjs';
import { liveUpdates } from '../server/live.mjs';

const mailbox=()=>randomUUID()+'@test.invalid';
const status=code=>err=>err.status===code;
async function setup(t) {
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  const secret=randomBytes(32).toString('hex');
  async function register(name) {
    const c=await startChallenge(db,secret,{mode:'register',name,email:mailbox()});
    return verifyChallenge(db,secret,c.id,c.code);
  }
  const email=mailbox();
  await addStaff(db,'Reviewer',email);
  const c=await startChallenge(db,secret,{mode:'login',email});
  const {user:staff}=await verifyChallenge(db,secret,c.id,c.code);
  return {db,secret,register,staff};
}
function fields() {
  const year=new Date().getUTCFullYear();
  return {plate:'QA'+Date.now(),insurer:'Test-only issuer',number:randomUUID(),starts:year+'-01-01',ends:year+'-12-31',
    premium:'1250.05',docId:randomUUID()};
}

test('A code creates a verified account once and logout revokes its session',async t=>{
  const {db,secret}=await setup(t), email=mailbox();
  const c=await startChallenge(db,secret,{mode:'register',name:'Owner',email});
  assert.equal(await db.get('SELECT id FROM accounts WHERE email=?',email),undefined);
  const {user,session}=await verifyChallenge(db,secret,c.id,c.code);
  assert.equal(user.role,'customer');
  assert.equal((await sessionUser(db,session.id,user.id)).id,user.id);
  await assert.rejects(verifyChallenge(db,secret,c.id,c.code),status(401));
  await db.run('DELETE FROM sessions WHERE id=?',session.id);
  assert.equal(await sessionUser(db,session.id,user.id),undefined);
});
test('Wrong attempts commit, expired codes fail and throttles expire',async t=>{
  const {db,secret}=await setup(t), email=mailbox();
  const input={mode:'register',name:'Owner',email};
  const c=await startChallenge(db,secret,input), wrong=c.code==='000000'?'000001':'000000';
  for(let i=0;i<5;i++) await assert.rejects(verifyChallenge(db,secret,c.id,wrong),status(401));
  await assert.rejects(verifyChallenge(db,secret,c.id,c.code),status(401));
  await assert.rejects(startChallenge(db,secret,input),status(429));
  await db.run('UPDATE rate_windows SET resets_at=0'); await sweepAuth(db);
  const next=await startChallenge(db,secret,input);
  await db.run('UPDATE challenges SET expires_at=0 WHERE id=?',next.id);
  await assert.rejects(verifyChallenge(db,secret,next.id,next.code),status(401));
  await limit(db,secret,'isolated',1,60000);
  await assert.rejects(limit(db,secret,'isolated',1,60000),status(429));
});
test('Only a provisioned staff email receives the staff role',async t=>{
  const {db,secret,register}=await setup(t);
  const {user}=await register('Customer');
  await assert.rejects(addStaff(db,'Operator',user.email),status(409));
  assert.equal((await startChallenge(db,secret,{mode:'login',email:mailbox()})).code,undefined);
  const c=await startChallenge(db,secret,{mode:'register',role:'staff',email:mailbox(),name:'Customer'});
  assert.equal((await verifyChallenge(db,secret,c.id,c.code)).user.role,'customer');
});
test('Calendar dates and currency use precise, validated values',()=>{
  const f=fields();assert.equal(termFields(f).paise,125005);
  assert.throws(()=>termFields({...f,starts:'2025-02-30'}),status(400));
  assert.throws(()=>termFields({...f,premium:'1.999'}),status(400));
  assert.throws(()=>termFields({...f,ends:'1900-01-01'}),status(400));
});
test('Access is scoped and simultaneous approvals create exactly one term',async t=>{
  const {db,register,staff}=await setup(t);
  const {user:owner}=await register('Owner'), {user:other}=await register('Other');
  const f=fields(), e=await enrol(db,owner,f);
  assert.equal((await dashboard(db,other)).length,0);
  assert.equal((await dashboard(db,staff))[0].requests[0].status,'pending');
  await assert.rejects(enrol(db,owner,f),status(409));
  await assert.rejects(requestRenewal(db,other,e.policyId),status(404));
  await assert.rejects(decide(db,owner,e.requestId,{status:'approved'}),status(403));
  assert.equal(await mayReadLinkedFile(db,other,f.docId),false);
  assert.equal(await mayReadLinkedFile(db,staff,f.docId),true);
  const results=await Promise.allSettled([1,2].map(()=>decide(db,staff,e.requestId,{status:'approved'})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  assert.equal((await dashboard(db,owner))[0].terms.length,1);
  assert.equal((await db.get('SELECT count(*) n FROM request_events')).n,2);
});
test('A declined submission remains in history and can be corrected',async t=>{
  const {db,register,staff}=await setup(t), {user}=await register('Owner');
  const f=fields(), e=await enrol(db,user,f);
  await assert.rejects(decide(db,staff,e.requestId,{status:'declined',note:''}),status(400));
  await decide(db,staff,e.requestId,{status:'declined',note:'Check page one.'});
  const next=await enrol(db,user,f);assert.equal(e.policyId,next.policyId);
  const [p]=await dashboard(db,user);assert.equal(p.terms.length,0);
  assert.equal(p.requests.find(r=>r.id===e.requestId).note,'Check page one.');
});
test('Renewal retains original terms and requires new non-overlapping evidence',async t=>{
  const {db,register,staff}=await setup(t), {user}=await register('Owner'), f=fields();
  const first=await enrol(db,user,f);await decide(db,staff,first.requestId,{status:'approved'});
  const renewal=await requestRenewal(db,user,first.policyId);
  await assert.rejects(requestRenewal(db,user,first.policyId),status(409));
  assert.equal((await dashboard(db,user))[0].terms.length,1);
  await assert.rejects(decide(db,staff,renewal.requestId,{...f,status:'approved'}),status(400));
  const y=Number(f.ends.slice(0,4))+1, next={...f,starts:y+'-01-01',ends:y+'-12-31',status:'approved'};
  await assert.rejects(decide(db,staff,renewal.requestId,next),status(409));
  next.docId=randomUUID();next.number=randomUUID();
  await assert.rejects(decide(db,staff,renewal.requestId,{...next,plate:'ZZ9999'}),status(400));
  await decide(db,staff,renewal.requestId,next);
  const [p]=await dashboard(db,user);assert.deepEqual(p.terms.map(x=>x.number),[next.number,f.number]);
  assert.equal(await mayReadLinkedFile(db,user,next.docId),true);
  assert.equal((await db.get('SELECT count(*) n FROM request_events')).n,4);
});
test('Live notifications reach the owner and staff and the session stream closes on logout',async t=>{
  const {db,register,staff}=await setup(t), owner=await register('Owner'), other=await register('Other');
  const live=liveUpdates(db);t.after(()=>live.close());
  function subscribe(user,sid){
    const res=new EventEmitter();res.output='';res.set=()=>{};res.flushHeaders=()=>{};
    res.end=()=>{res.ended=true;res.emit('close');};res.write=s=>{res.output+=s;};
    live.subscribe({user,sid},res);res.output='';return res;
  }
  const a=subscribe(owner.user,owner.session.id), b=subscribe(other.user,other.session.id), s=subscribe(staff,randomUUID());
  live.publish(owner.user.id);
  assert.match(a.output,/event: changed/);assert.match(s.output,/event: changed/);assert.equal(b.output,'');
  live.signOut(owner.session.id);assert.equal(a.ended,true);assert.equal(b.ended,undefined);
});
