import {dateOnly, requireValue} from './validation.mjs';

import {validCoverKind,coverLabel} from '../client/term-math.mjs';

function anchor(value,pageCount) {
  if (value == null) return null;
  const {page,box}=value;
  requireValue(Number.isSafeInteger(page) && page>=1 && page<=pageCount && Array.isArray(box) && box.length===4 &&
    box.every(n=>Number.isFinite(n) && n>=0 && n<=1) && box[2]>0 && box[3]>0 &&
    box[0]+box[2]<=1.00001 && box[1]+box[3]<=1.00001,400,'Select a date on a page of this certificate.');
  return {page,box};
}
export function checkPeriods(value,pageCount=Number.MAX_SAFE_INTEGER) {
  requireValue(Array.isArray(value) && value.length<=16,400,'Check the cover periods.');
  const seen=new Set();
  return value.map(row=>{
    requireValue(row && validCoverKind(row.kind) && !seen.has(row.kind),400,'Choose each type of cover once.');
    seen.add(row.kind);
    const starts=dateOnly(row.starts,'cover start date'), ends=dateOnly(row.ends,'cover expiry date');
    requireValue(ends>=starts,400,'The cover expiry must be on or after its start.');
    return {kind:row.kind,starts,ends,evidence:{starts:anchor(row.evidence?.starts,pageCount),ends:anchor(row.evidence?.ends,pageCount)}};
  });
}
export async function writePeriods(tx,id,periods) {
  await tx.run('DELETE FROM cover_periods WHERE request_id=?',id);
  for(const p of periods) await tx.run('INSERT INTO cover_periods VALUES(?,?,?,?,?)',id,p.kind,p.starts,p.ends,JSON.stringify(p.evidence));
}
export async function validateRenewal(tx,r,t,periods) {
  const latest=await tx.get('SELECT MAX(ends) ends FROM terms WHERE policy_id=?',r.policy_id);
  requireValue(latest?.ends,409,'First record an existing policy.');
  if(!periods.length) {
    const named=await tx.get('SELECT 1 FROM cover_periods c JOIN terms t ON t.request_id=c.request_id WHERE t.policy_id=? LIMIT 1',r.policy_id);
    requireValue(!named,400,'Select the cover being renewed and enter its dates.');
    requireValue(t.starts>latest.ends,400,'The new term must start after the previous term ends.');
    return;
  }
  for(const p of periods) {
    const conflict=await tx.get(`SELECT 1 FROM cover_periods c JOIN terms t ON t.request_id=c.request_id
      WHERE t.policy_id=? AND c.kind=? AND c.starts<=? AND c.ends>=? LIMIT 1`,r.policy_id,p.kind,p.ends,p.starts);
    requireValue(!conflict,409,'The dates overlap an approved '+coverLabel(p.kind)+' period.');
  }
}
