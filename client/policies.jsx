import { useState } from 'react';
import { post, coverage, dateLabel, timeLabel, money } from './api.js';
import { FileLink, TermForm } from './certificate.jsx';

const kindName={enrolment:'Existing policy',renewal:'Renewal'};
const stateName={pending:'Pending review',approved:'Approved',declined:'Declined'};
function Evidence({term}) {
  return <div className="evidence"><dl>
    <div><dt>Insurer</dt><dd>{term.insurer}</dd></div><div><dt>Policy number</dt><dd>{term.number}</dd></div>
    <div><dt>Coverage period</dt><dd>{dateLabel(term.starts)} – {dateLabel(term.ends)}</dd></div>
    <div><dt>Total premium</dt><dd>{money(term.paise)}</dd></div>
  </dl><FileLink id={term.doc_id}/></div>;
}
function Review({record,request,onChange}) {
  const [mode,setMode]=useState(''),[note,setNote]=useState(''),[verified,setVerified]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function send(status,fields={}) {
    await post('/requests/'+request.id+'/decision',{...fields,status,note});
    onChange(status==='approved'?'Policy record approved.':'Request declined. The customer can see your reason.');
  }
  async function finish(e) {
    e.preventDefault();setBusy(true);setError('');
    try {await send(mode);}catch(err){setError(err.message);}finally{setBusy(false);}
  }
  if (mode==='approved' && request.kind==='renewal') return <TermForm title="Record the renewed term" vehicle={record.plate}
    submitLabel="Approve and record renewal" onCancel={()=>setMode('')} onSubmit={fields=>send('approved',fields)}/>;
  return <section className="review-box"><h3>Staff decision</h3>
    {!mode ? <><p>Check ownership, the registration and the insurer-issued document before recording a term.</p>
      <div className="actions"><button className="primary" onClick={()=>setMode('approved')}>{request.kind==='renewal'?'Add renewed certificate':'Review for approval'}</button>
        <button className="secondary" onClick={()=>setMode('declined')}>Decline request</button></div></> :
      <form className="stack" onSubmit={finish}>
        {mode==='approved' && <label className="check"><input type="checkbox" required checked={verified} onChange={e=>setVerified(e.target.checked)}/>I checked the applicant, certificate and policy details.</label>}
        <label>{mode==='declined'?'Reason shown to the customer':'Review note (optional)'}
          <input required={mode==='declined'} minLength={mode==='declined'?3:undefined} maxLength="500" value={note} onChange={e=>setNote(e.target.value)}/></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button className="primary" disabled={busy}>{busy?'Saving…':mode==='approved'?'Confirm approval':'Confirm decline'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>{setMode('');setError('');}}>Cancel</button></div>
      </form>}
  </section>;
}
export function PolicyDetail({record,staff,onBack,onEnrol,onChange}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pending=record.requests.find(r=>r.status==='pending');
  async function renew() {
    setBusy(true);setError('');
    try {await post('/policies/'+record.id+'/renewals',{});onChange('Renewal request sent to staff.');}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <section className="card"><button className="link" onClick={onBack}>← All vehicles</button>
    <div className="section-title detail-title"><h2>{record.plate}</h2><span className="chip">{coverage(record.terms)}</span></div>
    {staff && <p className="muted">Customer · {record.owner_name}</p>}
    {pending && <div className="inbox"><strong>{kindName[pending.kind]} awaiting review</strong>
      <small>Submitted {timeLabel(pending.created_at)}</small>
      {pending.kind==='enrolment' && <Evidence term={pending}/>}
      {pending.kind==='renewal' && <p>Staff can record the new term once the insurer issues the renewed certificate.</p>}
    </div>}
    {staff && pending && <Review key={pending.id} request={pending} record={record} onChange={onChange}/>}
    {!staff && !pending && <div className="actions">{record.terms.length>0
      ? <button className="primary" disabled={busy} onClick={renew}>{busy?'Sending…':'Request renewal'}</button>
      : <button className="primary" onClick={onEnrol}>Resubmit existing policy</button>}</div>}
    {error && <p role="alert" className="error">{error}</p>}
    <h3 className="subhead">Recorded terms</h3>{record.terms.length===0 && <p className="muted">Staff-approved terms will appear here.</p>}
    {record.terms.map(t=><div className="term" key={t.id}><Evidence term={t}/></div>)}
    <h3 className="subhead">Request history</h3>
    {record.requests.map(r=><details className="history" key={r.id} open={r.status==='declined'?true:undefined}>
      <summary>{kindName[r.kind]} · {stateName[r.status]}<small>{timeLabel(r.created_at)}</small></summary>
      <p>Submitted {timeLabel(r.created_at)}.{r.decided_at?' Reviewed by '+r.reviewer+' on '+timeLabel(r.decided_at)+'.':''}</p>
      {r.note && <p><strong>Review note</strong><br/>{r.note}</p>}
      {r.kind==='enrolment' && <FileLink id={r.doc_id}>Original submission</FileLink>}
    </details>)}
  </section>;
}
export function PolicyList({policies,staff,select,newPolicy}) {
  const [filter,setFilter]=useState('all'),[search,setSearch]=useState('');
  const pending=p=>p.requests.some(r=>r.status==='pending');
  const filtered=policies.filter(p=>(filter==='all'||pending(p)) && (p.plate+' '+p.owner_name).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>Number(pending(b))-Number(pending(a)));
  return <section className="card"><div className="section-title"><h2>{staff?'Vehicle review queue':'Your vehicles'}</h2>
    {!staff && <button className="primary" onClick={newPolicy}>Add existing policy</button>}</div>
    {policies.length===0 ? <div className="empty"><h3>{staff?'Your review queue is empty':'Add your first certificate'}</h3>
      <p>{staff?'Customer submissions will appear here automatically.':'Have the policy summary page ready. The reader can help fill in the registration, dates and premium.'}</p></div> :
      <><div className="filters"><label>Find a vehicle<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <label>Show<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All vehicles</option><option value="pending">Pending review</option></select></label></div>
      {filtered.length===0 && <p className="empty">No records match this search.</p>}
      <div className="vehicle-list">{filtered.map(p=><button key={p.id} className="vehicle-row" onClick={()=>select(p.id)}>
        <span><strong>{p.plate}</strong><small>{staff?p.owner_name:p.terms[0]?.insurer || 'Submitted policy'}</small></span>
        <span className={'chip '+(pending(p)?'amber':'')}>{pending(p)?'Pending review':coverage(p.terms)}</span><span aria-hidden="true">→</span>
      </button>)}</div></>}
  </section>;
}
