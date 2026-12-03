import {requireValue,uuid} from './validation.mjs';

function storedFields(input) {
  requireValue(input && typeof input==='object' && !Array.isArray(input),400,'Check the draft fields.');
  const fields={};
  for(const name of ['plate','insurer','number','premium','starts','ends','covers']) {
    if(input[name]===undefined) continue;
    requireValue(typeof input[name]==='string' && input[name].length<=500,400,'Check the saved '+name+'.');
    fields[name]=input[name];
  }
  if(input.periods!==undefined) {
    requireValue(Array.isArray(input.periods) && input.periods.length<=16 && JSON.stringify(input.periods).length<18000,400,'Check the cover periods.');
    fields.periods=input.periods;
  }
  return JSON.stringify(fields);
}
const selectDraft=`SELECT d.id,d.doc_id,d.fields,d.revision,d.updated_at,d.request_id,r.status,r.policy_id
  FROM policy_drafts d LEFT JOIN requests r ON r.id=d.request_id`;
function display(row){return {...row,fields:JSON.parse(row.fields)};}
export async function beginDraft(db,user,id,doc) {
  requireValue(user.role==='customer',403,'Customer access required.');
  uuid(id);
  return db.transaction(async tx=>{
    requireValue(!await tx.get('SELECT 1 FROM document_deletions WHERE doc_id=?',doc._id),409,'This upload was removed.');
    const named=await tx.get(selectDraft+' WHERE d.id=? AND d.owner_id=?',id,user.id);
    if(named){requireValue(named.doc_id===doc._id,409,'This draft belongs to a different upload.');return display(named);}
    const previous=await tx.get(selectDraft+" WHERE d.doc_id=? AND d.owner_id=? AND (d.request_id IS NULL OR r.status<>'declined') ORDER BY d.updated_at DESC LIMIT 1",doc._id,user.id);
    if(previous)return display(previous);
    await tx.run('INSERT OR IGNORE INTO policy_drafts(id,owner_id,doc_id,fields,updated_at) VALUES(?,?,?,?,?)',
      id,user.id,doc._id,storedFields({...doc.analysis.fields,periods:doc.analysis.periods || []}),Date.now());
    const row=await tx.get(selectDraft+' WHERE d.id=? AND d.owner_id=? AND d.doc_id=?',id,user.id,doc._id);
    requireValue(row,409,'This draft belongs to a different upload.');
    return display(row);
  });
}
export async function listDrafts(db,user) {
  return (await db.all(selectDraft+' WHERE d.owner_id=? ORDER BY d.updated_at DESC',user.id)).map(display);
}
export async function saveDraft(db,user,id,revision,fields) {
  return db.transaction(async tx=>{
    const row=await tx.get(selectDraft+' WHERE d.id=? AND d.owner_id=?',uuid(id),user.id);
    requireValue(row,404,'Draft unavailable.');
    if(row.request_id) return display(row);
    requireValue(row.revision===revision,409,'This draft changed in another window. Reopen its saved version.');
    const saved=storedFields(fields), now=Date.now();
    await tx.run('UPDATE policy_drafts SET fields=?,revision=revision+1,updated_at=? WHERE id=?',saved,now,id);
    return display({...row,fields:saved,revision:row.revision+1,updated_at:now});
  });
}
