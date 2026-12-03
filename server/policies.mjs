import { randomUUID } from 'node:crypto';
import { clean, plate, requireValue, termFields, uuid } from './validation.mjs';
import { recordReview, reviewFields } from './learning.mjs';

import {visiblePolicy,scopeArgs} from './fleets.mjs';
import {checkPeriods,writePeriods,validateRenewal} from './cover-periods.mjs';

export const linkedDocuments = `SELECT policy_id,doc_id FROM requests
  UNION ALL SELECT policy_id,doc_id FROM terms
  UNION ALL SELECT r.policy_id,m.doc_id FROM correction_messages m JOIN requests r ON r.id=m.request_id`;

async function available(tx,id) {
  requireValue(!await tx.get('SELECT 1 FROM document_deletions WHERE doc_id=?',id),409,'This upload was deleted. Choose another certificate.');
}
async function logEvent(db, requestId, actor, action, now) {
  await db.run('INSERT INTO request_events(request_id,actor_id,action,at) VALUES(?,?,?,?)',requestId,actor,action,now);
}
async function withoutPending(db, id) {
  requireValue(!await db.get("SELECT id FROM requests WHERE policy_id=? AND status='pending'",id),409,
    'There is already an open request for this vehicle.');
}
async function writeCovers(tx, id, value) {
  if (value === undefined) return;
  const text = clean(value,'listed covers',0,500);
  const names = [...new Set(text.split(',').map(s=>s.trim()).filter(Boolean))];
  requireValue(names.length <= 16 && names.every(s=>s.length<=80),400,'Enter up to 16 cover names, each up to 80 characters.');
  await tx.run('INSERT INTO request_covers(request_id,names) VALUES(?,?) ON CONFLICT(request_id) DO UPDATE SET names=excluded.names',
    id,JSON.stringify(names));
}
async function updatePlate(tx, r, registration) {
  const reg = plate(registration);
  if (reg === r.plate) return reg;
  requireValue(r.kind === 'enrolment',400,'The renewed certificate must match this vehicle.');
  const other = await tx.get('SELECT id FROM policies WHERE owner_id=? AND plate=? AND id<>?',r.owner_id,reg,r.policy_id);
  requireValue(!other,409,'This registration already has a record in this account.');
  await tx.run('UPDATE policies SET plate=? WHERE id=?',reg,r.policy_id);
  return reg;
}
export async function enrol(db, user, input, certificate) {
  requireValue(user.role === 'customer',403,'Customer access required.');
  const reg = plate(input.plate);
  const t = termFields(input);
  return db.transaction(async tx => {
    if(input.draftId) {
      const draft=await tx.get('SELECT d.*,r.policy_id FROM policy_drafts d LEFT JOIN requests r ON r.id=d.request_id WHERE d.id=? AND d.owner_id=?',uuid(input.draftId),user.id);
      requireValue(draft && draft.doc_id===t.docId,404,'Draft unavailable.');
      if(draft.request_id) return {requestId:draft.request_id,policyId:draft.policy_id,ownerId:user.id};
      requireValue(draft.revision===input.revision,409,'This draft changed in another window. Reopen it before submitting.');
    }
    await available(tx,t.docId);
    const now = Date.now();
    let policy = await tx.get('SELECT id FROM policies WHERE owner_id=? AND plate=?',user.id,reg);
    if (!policy) {
      policy = {id:randomUUID()};
      await tx.run('INSERT INTO policies VALUES(?,?,?,?)',policy.id,user.id,reg,now);
    }
    await withoutPending(tx,policy.id);
    requireValue(!await tx.get('SELECT id FROM terms WHERE policy_id=?',policy.id),409,
      'This vehicle already has a recorded term. Open it to request renewal.');
    const id = randomUUID();
    await tx.run(`INSERT INTO requests(id,policy_id,kind,created_at,insurer,number,starts,ends,paise,doc_id)
      VALUES(?,?,'enrolment',?,?,?,?,?,?,?)`,id,policy.id,now,t.insurer,t.number,t.starts,t.ends,t.paise,t.docId);
    await writeCovers(tx,id,input.covers);
    await writePeriods(tx,id,checkPeriods(input.periods || [],certificate?.analysis.pageCount));
    if(input.draftId) await tx.run('UPDATE policy_drafts SET request_id=?,updated_at=? WHERE id=?',id,now,input.draftId);
    await logEvent(tx,id,user.id,'submitted',now);
    return {requestId:id,policyId:policy.id,ownerId:user.id};
  });
}
export async function requestRenewal(db, user, policyId) {
  return db.transaction(async tx => {
    const p = await tx.get(`SELECT p.id,p.owner_id FROM policies p WHERE p.id=? AND (p.owner_id=? OR EXISTS(
      SELECT 1 FROM fleet_vehicles v JOIN fleet_members m ON v.fleet_id=m.fleet_id WHERE v.policy_id=p.id AND m.user_id=? AND m.role='manager'))`,uuid(policyId),user.id,user.id);
    requireValue(p,404,'Vehicle record unavailable.');
    await withoutPending(tx,p.id);
    requireValue(await tx.get('SELECT id FROM terms WHERE policy_id=?',p.id),409,'First record an existing policy.');
    const id = randomUUID(), now = Date.now();
    await tx.run("INSERT INTO requests(id,policy_id,kind,created_at) VALUES(?,?,'renewal',?)",id,p.id,now);
    await logEvent(tx,id,user.id,'submitted',now);
    return {requestId:id,policyId:p.id,ownerId:p.owner_id};
  });
}
async function pendingRequest(db,user,id) {
  const r = await db.get(`SELECT r.*,p.owner_id,p.plate,v.fleet_id,fa.user_id assignee_id FROM requests r JOIN policies p ON p.id=r.policy_id
    LEFT JOIN fleet_vehicles v ON v.policy_id=p.id LEFT JOIN fleet_assignments fa ON fa.request_id=r.id
    WHERE r.id=? AND `+visiblePolicy,uuid(id),...scopeArgs(user));
  requireValue(r,404,'Request unavailable.');
  requireValue(r.status === 'pending',409,'This request has already been decided.');
  return r;
}
export async function requestForReview(db,user,id) {
  const r = await pendingRequest(db,user,id);
  requireValue(r.fleet_id ? r.assignee_id===user.id : user.role==='staff',403,'Only the authorised reviewer can handle this request.');
  requireValue(r.owner_id !== user.id,403,'Another reviewer must handle this request.');
  return r;
}
const lastMessage = (db,id) => db.get('SELECT id,kind,field FROM correction_messages WHERE request_id=? ORDER BY id DESC LIMIT 1',id);
function checkVersion(last, expected) {
  requireValue(expected === (last?.id ?? 0),409,'This conversation changed. Read the latest reply and try again.');
}
export async function correction(db,user,id,input,certificate) {
  const body = typeof input?.message === 'string' ? input.message.trim().replace(/\r\n?/g,'\n') : '';
  requireValue(body.length>=2 && body.length<=1000 && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(body),
    400,'Write a correction or reply of 2–1,000 characters.');
  return db.transaction(async tx=>{
    const r=await pendingRequest(tx,user,id);
    const ask=r.owner_id!==user.id;
    if(ask) { await requestForReview(tx,user,id); requireValue(!input.fields,403,'Only the customer can submit corrected details.'); }
    const last = await lastMessage(tx,id);
    checkVersion(last,input.lastMessageId);
    requireValue(ask ? last?.kind !== 'ask' : last?.kind === 'ask',409,
      ask ? 'The customer already has a correction to answer.' : 'There is no open correction to answer.');
    const field = ask ? input.field : last.field;
    requireValue([...reviewFields,'document','covers','other'].includes(field),400,'Choose the detail that needs a correction.');
    let docId = r.doc_id;
    if (!ask && input.fields) {
      const t = termFields(input.fields);
      await available(tx,t.docId);
      await updatePlate(tx,r,input.fields.plate);
      await tx.run('UPDATE requests SET insurer=?,number=?,starts=?,ends=?,paise=?,doc_id=? WHERE id=?',
        t.insurer,t.number,t.starts,t.ends,t.paise,t.docId,id);
      await writeCovers(tx,id,input.fields.covers);
      if(input.fields.periods!==undefined || r.doc_id!==t.docId)
        await writePeriods(tx,id,checkPeriods(input.fields.periods || [],certificate?.analysis.pageCount));
      docId = t.docId;
    }
    await tx.run('INSERT INTO correction_messages(request_id,author_id,kind,field,body,at,doc_id) VALUES(?,?,?,?,?,?,?)',
      id,user.id,ask?'ask':'reply',field,body,Date.now(),docId);
    return {requestId:id,policyId:r.policy_id,ownerId:r.owner_id};
  });
}
export async function decide(db,user,id,input,certificate) {
  const status = input?.status;
  requireValue(['approved','declined'].includes(status),400,'Select a decision.');
  const note = clean(input?.note ?? '', 'review note', status === 'declined' ? 3 : 0, 500);
  return db.transaction(async tx=>{
    const r = await requestForReview(tx,user,id);
    const last = await lastMessage(tx,id);
    if (input.lastMessageId !== undefined || input.reviewed) checkVersion(last,input.lastMessageId);
    if (status === 'approved') {
      requireValue(last?.kind !== 'ask',409,'Wait for the customer to reply to the open correction.');
      let reg = r.plate;
      let t = {insurer:r.insurer,number:r.number,starts:r.starts,ends:r.ends,paise:r.paise,docId:r.doc_id};
      if (input.docId || r.kind === 'renewal') {
        t = termFields(input);
        reg = await updatePlate(tx,r,input.plate);
      }
      if (r.kind === 'enrolment') requireValue(t.docId === r.doc_id,409,'The submitted certificate changed. Reopen the review.');
      if (certificate) requireValue(certificate._id === t.docId,409,'The certificate changed. Reopen the review.');
      await available(tx,t.docId);
      const stored=await tx.all('SELECT * FROM cover_periods WHERE request_id=?',id);
      const periods=checkPeriods(input.periods ?? (r.doc_id===t.docId ? stored.map(p=>({...p,evidence:JSON.parse(p.evidence)})) : []),certificate?.analysis.pageCount);
      requireValue(periods.every(p=>p.evidence.starts && p.evidence.ends),400,'Mark the start and expiry on the certificate for each cover before approving.');
      if (r.kind === 'renewal') {
        await validateRenewal(tx,r,t,periods);
        requireValue(!await tx.get('SELECT id FROM terms WHERE policy_id=? AND doc_id=?',r.policy_id,t.docId),
          409,'Attach the newly issued renewal certificate.');
      }
      await tx.run('INSERT INTO terms(id,policy_id,request_id,insurer,number,starts,ends,paise,doc_id) VALUES(?,?,?,?,?,?,?,?,?)',
        randomUUID(),r.policy_id,id,t.insurer,t.number,t.starts,t.ends,t.paise,t.docId);
      await writeCovers(tx,id,input.covers);
      await writePeriods(tx,id,periods);
      if (input.reviewed === true) {
        if(certificate?.fingerprint) await tx.run('INSERT INTO review_fingerprints VALUES(?,?)',id,certificate.fingerprint);
        await recordReview(tx,id,certificate?.analysis,{...t,plate:reg,premium:(t.paise/100).toFixed(2)});
      }
    }
    const now = Date.now();
    await tx.run('UPDATE requests SET status=?,reviewer_id=?,decided_at=?,note=? WHERE id=?',status,user.id,now,note,id);
    await logEvent(tx,id,user.id,status,now);
    return {requestId:id,policyId:r.policy_id,ownerId:r.owner_id};
  });
}
export async function mayReadLinkedFile(db,user,docId) {
  return !!await db.get("SELECT 1 FROM ("+linkedDocuments+") l JOIN policies p ON p.id=l.policy_id "+
    "WHERE l.doc_id=? AND "+visiblePolicy+" LIMIT 1",docId,...scopeArgs(user));
}
export async function dashboard(db,user) {
  return db.transaction(async tx=>{
    const args=scopeArgs(user), scope=' WHERE '+visiblePolicy+' ';
    const policies = await tx.all(`SELECT p.id,p.plate,p.owner_id,a.name owner_name,p.created_at,v.fleet_id,
      (SELECT role FROM fleet_members WHERE fleet_id=v.fleet_id AND user_id=?) fleet_role FROM policies p
      LEFT JOIN fleet_vehicles v ON v.policy_id=p.id JOIN accounts a ON a.id=p.owner_id` + scope + 'ORDER BY p.created_at DESC,p.id',user.id,...args);
    const terms = await tx.all(`SELECT t.*,c.names FROM terms t JOIN policies p ON p.id=t.policy_id
      LEFT JOIN request_covers c ON c.request_id=t.request_id` + scope + 'ORDER BY (SELECT decided_at FROM requests WHERE id=t.request_id) DESC,t.rowid DESC',...args);
    const requests = await tx.all(`SELECT r.*,a.name reviewer,c.names,fa.user_id assignee_id,assigned.name assignee FROM requests r JOIN policies p ON p.id=r.policy_id
      LEFT JOIN fleet_assignments fa ON fa.request_id=r.id LEFT JOIN accounts assigned ON assigned.id=fa.user_id LEFT JOIN accounts a ON a.id=r.reviewer_id LEFT JOIN request_covers c ON c.request_id=r.id` +
      scope + 'ORDER BY r.created_at DESC,r.rowid DESC',...args);
    const messages = await tx.all(`SELECT m.*,a.name author FROM correction_messages m
      JOIN accounts a ON a.id=m.author_id JOIN requests r ON r.id=m.request_id JOIN policies p ON p.id=r.policy_id` +
      scope + 'ORDER BY m.id',...args);
    const rows=await tx.all('SELECT cp.* FROM cover_periods cp JOIN requests r ON r.id=cp.request_id JOIN policies p ON p.id=r.policy_id'+scope,...args);
    const periods=new Map();
    for(const row of rows){
      if(!periods.has(row.request_id)) periods.set(row.request_id,[]);
      periods.get(row.request_id).push({kind:row.kind,starts:row.starts,ends:row.ends,evidence:JSON.parse(row.evidence)});
    }
    const byPolicy = new Map(policies.map(p=>[p.id,{...p,terms:[],requests:[]}]));
    const byRequest = new Map();
    for (const {names,...term} of terms) byPolicy.get(term.policy_id).terms.push({...term,periods:periods.get(term.request_id) || [],covers:JSON.parse(names || '[]')});
    for (const {names,...row} of requests) {
      const policy=byPolicy.get(row.policy_id);
      const canReview=policy.owner_id!==user.id && (policy.fleet_id ? row.assignee_id===user.id : user.role==='staff');
      const request = {...row,canReview,periods:periods.get(row.id) || [],covers:JSON.parse(names || '[]'),messages:[]};
      byRequest.set(row.id,request);
      byPolicy.get(row.policy_id).requests.push(request);
    }
    for (const msg of messages) byRequest.get(msg.request_id).messages.push(msg);
    return [...byPolicy.values()];
  },'read');
}
