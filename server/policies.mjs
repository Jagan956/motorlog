import { randomUUID } from 'node:crypto';
import { clean, plate, requireValue, termFields, uuid } from './validation.mjs';

async function logEvent(db, requestId, actor, action, now) {
  await db.run('INSERT INTO request_events(request_id,actor_id,action,at) VALUES(?,?,?,?)',requestId,actor,action,now);
}
async function withoutPending(db, id) {
  const open = await db.get("SELECT id FROM requests WHERE policy_id=? AND status='pending'",id);
  requireValue(!open, 409, 'There is already an open request for this vehicle.');
}
export async function enrol(db, user, input) {
  requireValue(user.role === 'customer',403,'Customer access required.');
  const reg = plate(input.plate);
  const t = termFields(input);
  return db.transaction(async tx => {
    const now = Date.now();
    let policy = await tx.get('SELECT id FROM policies WHERE owner_id=? AND plate=?',user.id,reg);
    if (!policy) {
      policy = { id: randomUUID() };
      await tx.run('INSERT INTO policies VALUES(?,?,?,?)',policy.id,user.id,reg,now);
    }
    await withoutPending(tx, policy.id);
    requireValue(!await tx.get('SELECT id FROM terms WHERE policy_id=?',policy.id),409,
      'This vehicle already has a recorded term. Open it to request renewal.');
    const id = randomUUID();
    await tx.run(`INSERT INTO requests(id,policy_id,kind,created_at,insurer,number,starts,ends,paise,doc_id)
      VALUES(?,?,'enrolment',?,?,?,?,?,?,?)`,id,policy.id,now,t.insurer,t.number,t.starts,t.ends,t.paise,t.docId);
    await logEvent(tx,id,user.id,'submitted',now);
    return { requestId: id, policyId: policy.id, ownerId: user.id };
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
    return { requestId: id, policyId: p.id, ownerId: user.id };
  });
}
export async function requestForReview(db, user, id) {
  requireValue(user.role === 'staff',403,'Staff access required.');
  const r = await db.get(`SELECT r.*,p.owner_id,p.plate FROM requests r JOIN policies p ON p.id=r.policy_id
    WHERE r.id=?`,uuid(id));
  requireValue(r,404,'Request unavailable.');
  requireValue(r.owner_id !== user.id,403,'Another reviewer must handle this request.');
  requireValue(r.status === 'pending',409,'This request has already been decided.');
  return r;
}
export async function decide(db, user, id, input) {
  const status = input?.status;
  requireValue(['approved','declined'].includes(status),400,'Select a decision.');
  const note = clean(input?.note ?? '', 'review note', status === 'declined' ? 3 : 0, 500);
  return db.transaction(async tx => {
    const r = await requestForReview(tx,user,id);
    if (status === 'approved') {
      let t = { insurer:r.insurer,number:r.number,starts:r.starts,ends:r.ends,paise:r.paise,docId:r.doc_id };
      if (r.kind === 'renewal') {
        requireValue(plate(input.plate) === r.plate,400,'The renewed certificate must match this vehicle.');
        t = termFields(input);
        const prior = await tx.get('SELECT ends FROM terms WHERE policy_id=? ORDER BY ends DESC LIMIT 1',r.policy_id);
        requireValue(prior && t.starts > prior.ends,400,'The new term must start after the previous term ends.');
        requireValue(!await tx.get('SELECT id FROM terms WHERE policy_id=? AND doc_id=?',r.policy_id,t.docId),
          409,'Attach the newly issued renewal certificate.');
      }
      await tx.run('INSERT INTO terms(id,policy_id,request_id,insurer,number,starts,ends,paise,doc_id) VALUES(?,?,?,?,?,?,?,?,?)',randomUUID(),r.policy_id,id,t.insurer,t.number,t.starts,t.ends,t.paise,t.docId);
    }
    const now = Date.now();
    await tx.run('UPDATE requests SET status=?,reviewer_id=?,decided_at=?,note=? WHERE id=?',status,user.id,now,note,id);
    await logEvent(tx,id,user.id,status,now);
    return { requestId:id, policyId:r.policy_id, ownerId:r.owner_id };
  });
}
export async function mayReadLinkedFile(db, user, docId) {
  // Each UNION arm is scoped through the policy owner. Staff can open evidence for submitted cases.
  return !!await db.get(`SELECT 1 FROM policies p JOIN (
    SELECT policy_id,doc_id FROM requests WHERE doc_id=?
    UNION ALL SELECT policy_id,doc_id FROM terms WHERE doc_id=?
  ) linked ON p.id=linked.policy_id WHERE (?='staff' OR p.owner_id=?) LIMIT 1`,docId,docId,user.role,user.id);
}
export async function dashboard(db, user) {
  return db.transaction(async tx => {
    const args = [user.role,user.id];
    const scope = " WHERE (?='staff' OR p.owner_id=?) ";
    const policies = await tx.all(`SELECT p.id,p.plate,a.name owner_name,p.created_at FROM policies p
      JOIN accounts a ON a.id=p.owner_id` + scope + 'ORDER BY p.created_at DESC,p.id',...args);
    const terms = await tx.all('SELECT t.* FROM terms t JOIN policies p ON p.id=t.policy_id' + scope +
      'ORDER BY t.ends DESC,t.id',...args);
    const requests = await tx.all(`SELECT r.*,a.name reviewer FROM requests r JOIN policies p ON p.id=r.policy_id
      LEFT JOIN accounts a ON a.id=r.reviewer_id` + scope + 'ORDER BY r.created_at DESC,r.rowid DESC',...args);
    const byPolicy = new Map(policies.map(p => [p.id,{...p,terms:[],requests:[]}]));
    for (const term of terms) byPolicy.get(term.policy_id).terms.push(term);
    for (const request of requests) byPolicy.get(request.policy_id).requests.push(request);
    return [...byPolicy.values()];
  },'read');
}
