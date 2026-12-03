import {randomUUID} from 'node:crypto';
import {clean,emailAddress,requireValue,uuid} from './validation.mjs';

// Queries using this condition join the vehicle as p. Platform reviewers handle personal vehicles.
export const visiblePolicy = `(p.owner_id=? OR
  (?='staff' AND NOT EXISTS(SELECT 1 FROM fleet_vehicles v WHERE v.policy_id=p.id)) OR
  EXISTS(SELECT 1 FROM fleet_vehicles v JOIN fleet_members m ON m.fleet_id=v.fleet_id
    WHERE v.policy_id=p.id AND m.user_id=?))`;
export const scopeArgs=user=>[user.id,user.role,user.id];
async function member(db,user,id,manager=false) {
  const m=await db.get('SELECT role FROM fleet_members WHERE fleet_id=? AND user_id=?',uuid(id),user.id);
  requireValue(m,404,'Fleet unavailable.');
  if(manager) requireValue(m.role==='manager',403,'Fleet manager access required.');
  return m;
}
export async function listFleets(db,user) {
  return db.transaction(async tx=>{
    const fleets=await tx.all('SELECT f.id,f.name,m.role FROM fleets f JOIN fleet_members m ON m.fleet_id=f.id WHERE m.user_id=? ORDER BY f.name',user.id);
    const invitations=await tx.all('SELECT f.id,f.name FROM fleets f JOIN fleet_invites i ON i.fleet_id=f.id WHERE i.email=? ORDER BY f.name',user.email);
    const people=await tx.all(`SELECT m.fleet_id,m.user_id,a.name,m.role FROM fleet_members m JOIN accounts a ON a.id=m.user_id
      WHERE m.fleet_id IN (SELECT fleet_id FROM fleet_members WHERE user_id=?) ORDER BY a.name`,user.id);
    return {fleets:fleets.map(f=>({...f,members:people.filter(p=>p.fleet_id===f.id)})),invitations};
  },'read');
}
export async function createFleet(db,user,name) {
  const id=randomUUID(), label=clean(name,'company name',2,100);
  await db.transaction(async tx=>{
    await tx.run('INSERT INTO fleets VALUES(?,?,?)',id,label,Date.now());
    await tx.run("INSERT INTO fleet_members VALUES(?,?,'manager')",id,user.id);
  });
  return {id};
}
export async function invite(db,user,id,address) {
  const email=emailAddress(address);
  await db.transaction(async tx=>{
    await member(tx,user,id,true);
    const joined=await tx.get('SELECT 1 FROM fleet_members m JOIN accounts a ON a.id=m.user_id WHERE m.fleet_id=? AND a.email=?',id,email);
    requireValue(!joined,409,'This person already belongs to the fleet.');
    await tx.run('INSERT OR IGNORE INTO fleet_invites VALUES(?,?)',id,email);
  });
}
export async function acceptInvite(db,user,id) {
  await db.transaction(async tx=>{
    const taken=await tx.run('DELETE FROM fleet_invites WHERE fleet_id=? AND email=?',uuid(id),user.email);
    requireValue(taken.changes,404,'Invitation unavailable.');
    await tx.run("INSERT OR IGNORE INTO fleet_members VALUES(?,?,'reviewer')",id,user.id);
  });
}
export async function linkVehicle(db,user,id,policyId) {
  await db.transaction(async tx=>{
    await member(tx,user,id,true);
    const p=await tx.get('SELECT 1 FROM policies WHERE id=? AND owner_id=?',uuid(policyId),user.id);
    requireValue(p,404,'Choose a vehicle you own.');
    const existing=await tx.get('SELECT fleet_id FROM fleet_vehicles WHERE policy_id=?',policyId);
    requireValue(!existing || existing.fleet_id===id,409,'This vehicle already belongs to a fleet.');
    await tx.run('INSERT OR IGNORE INTO fleet_vehicles VALUES(?,?)',policyId,id);
  });
}
export async function assign(db,user,id,requestId,assignee) {
  await db.transaction(async tx=>{
    await member(tx,user,id,true);
    const r=await tx.get(`SELECT r.status,p.owner_id FROM requests r JOIN fleet_vehicles v ON v.policy_id=r.policy_id
      JOIN policies p ON p.id=v.policy_id WHERE v.fleet_id=? AND r.id=?`,id,uuid(requestId));
    requireValue(r,404,'Fleet request unavailable.');
    requireValue(r.status==='pending',409,'This request has already been decided.');
    requireValue(r.owner_id!==assignee && await tx.get('SELECT 1 FROM fleet_members WHERE fleet_id=? AND user_id=?',id,uuid(assignee)),
      400,'Choose a fleet reviewer other than the vehicle owner.');
    await tx.run(`INSERT INTO fleet_assignments VALUES(?,?,?,?) ON CONFLICT(request_id) DO UPDATE SET
      user_id=excluded.user_id,assigned_by=excluded.assigned_by,assigned_at=excluded.assigned_at`,requestId,assignee,user.id,Date.now());
  });
}
