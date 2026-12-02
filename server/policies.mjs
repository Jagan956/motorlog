import { randomUUID } from 'node:crypto';
import { clean, plate, requireValue, termFields, uuid } from './validation.mjs';
import { recordReview, reviewFields } from './learning.mjs';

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
export async function enrol(db, user, input) {
  requireValue(user.role === 'customer',403,'Customer access required.');
  const reg = plate(input.plate);
  const t = termFields(input);
  return db.transaction(async tx => {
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
    await logEvent(tx,id,user.id,'submitted',now);
    return {requestId:id,policyId:policy.id,ownerId:user.id};
  });
}
export async function requestRenewal(db, user, policyId) {
  requireValue(user.role === 'customer',403,'Customer access required.');
  return db.transaction(async tx => {
    const p = await tx.get('SELECT id FROM policies WHERE id=? AND owner_id=?',uuid(policyId),user.id);
    requireValue(p,404,'Vehicle record unavailable.');
    await withoutPending(tx,p.id);
    requireValue(await tx.get('SELECT id FROM terms WHERE policy_id=?',p.id),409,'First record an existing policy.');
    const id = randomUUID(), now = Date.now();
    await tx.run("INSERT INTO requests(id,policy_id,kind,created_at) VALUES(?,?,'renewal',?)",id,p.id,now);
    await logEvent(tx,id,user.id,'submitted',now);
    return {requestId:id,policyId:p.id,ownerId:user.id};
  });
}
async function pendingRequest(db,user,id) {
  const r = await db.get(`SELECT r.*,p.owner_id,p.plate FROM requests r JOIN policies p ON p.id=r.policy_id
    WHERE r.id=? AND (?='staff' OR p.owner_id=?)`,uuid(id),user.role,user.id);
  requireValue(r,404,'Request unavailable.');
  requireValue(r.status === 'pending',409,'This request has already been decided.');
  return r;
}
export async function requestForReview(db,user,id) {
  requireValue(user.role === 'staff',403,'Staff access required.');
  const r = await pendingRequest(db,user,id);
  requireValue(r.owner_id !== user.id,403,'Another reviewer must handle this request.');
  return r;
}
const lastMessage = (db,id) => db.get('SELECT id,kind,field FROM correction_messages WHERE request_id=? ORDER BY id DESC LIMIT 1',id);
function checkVersion(last, expected) {
  requireValue(expected === (last?.id ?? 0),409,'This conversation changed. Read the latest reply and try again.');
}
export async function correction(db,user,id,input) {
  const ask = user.role === 'staff';
  const body = typeof input?.message === 'string' ? input.message.trim().replace(/\r\n?/g,'\n') : '';
  requireValue(body.length>=2 && body.length<=1000 && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(body),
    400,'Write a correction or reply of 2–1,000 characters.');
  return db.transaction(async tx=>{
    const r = ask ? await requestForReview(tx,user,id) : await pendingRequest(tx,user,id);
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
      if (r.kind === 'renewal') {
        const prior = await tx.get('SELECT ends FROM terms WHERE policy_id=? ORDER BY ends DESC LIMIT 1',r.policy_id);
        requireValue(prior && t.starts > prior.ends,400,'The new term must start after the previous term ends.');
        requireValue(!await tx.get('SELECT id FROM terms WHERE policy_id=? AND doc_id=?',r.policy_id,t.docId),
          409,'Attach the newly issued renewal certificate.');
      }
      await tx.run('INSERT INTO terms(id,policy_id,request_id,insurer,number,starts,ends,paise,doc_id) VALUES(?,?,?,?,?,?,?,?,?)',
        randomUUID(),r.policy_id,id,t.insurer,t.number,t.starts,t.ends,t.paise,t.docId);
      await writeCovers(tx,id,input.covers);
      if (input.reviewed === true) {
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
    "WHERE l.doc_id=? AND (?='staff' OR p.owner_id=?) LIMIT 1",docId,user.role,user.id);
}
export async function dashboard(db,user) {
  return db.transaction(async tx=>{
    const args = [user.role,user.id];
    const scope = " WHERE (?='staff' OR p.owner_id=?) ";
    const policies = await tx.all(`SELECT p.id,p.plate,a.name owner_name,p.created_at FROM policies p
      JOIN accounts a ON a.id=p.owner_id` + scope + 'ORDER BY p.created_at DESC,p.id',...args);
    const terms = await tx.all(`SELECT t.*,c.names FROM terms t JOIN policies p ON p.id=t.policy_id
      LEFT JOIN request_covers c ON c.request_id=t.request_id` + scope + 'ORDER BY t.ends DESC,t.id',...args);
    const requests = await tx.all(`SELECT r.*,a.name reviewer,c.names FROM requests r JOIN policies p ON p.id=r.policy_id
      LEFT JOIN accounts a ON a.id=r.reviewer_id LEFT JOIN request_covers c ON c.request_id=r.id` +
      scope + 'ORDER BY r.created_at DESC,r.rowid DESC',...args);
    const messages = await tx.all(`SELECT m.*,a.name author FROM correction_messages m
      JOIN accounts a ON a.id=m.author_id JOIN requests r ON r.id=m.request_id JOIN policies p ON p.id=r.policy_id` +
      scope + 'ORDER BY m.id',...args);
    const byPolicy = new Map(policies.map(p=>[p.id,{...p,terms:[],requests:[]}]));
    const byRequest = new Map();
    for (const {names,...term} of terms) byPolicy.get(term.policy_id).terms.push({...term,covers:JSON.parse(names || '[]')});
    for (const {names,...row} of requests) {
      const request = {...row,covers:JSON.parse(names || '[]'),messages:[]};
      byRequest.set(row.id,request);
      byPolicy.get(row.policy_id).requests.push(request);
    }
    for (const msg of messages) byRequest.get(msg.request_id).messages.push(msg);
    return [...byPolicy.values()];
  },'read');
}
