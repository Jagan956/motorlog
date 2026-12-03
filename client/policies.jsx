import {PeriodList} from './covers.jsx';
import {coverLabel,coverSummary} from './term-math.mjs';
import { useState } from 'react';
import { post, coverage, currentDate,dateLabel, timeLabel, money } from './api.js';
import { FileLink, SavedPreview, TermForm } from './certificate.jsx';
import { CalendarLink, Comparison, fieldLabels } from './insights.jsx';

const kindName={enrolment:'Existing policy',renewal:'Renewal'};
const stateName={pending:'Pending review',approved:'Approved',declined:'Declined'};
const waiting = r=>r?.messages?.at(-1)?.kind==='ask';
const pendingFor = p=>p.requests.find(r=>r.status==='pending');

function Evidence({term,recorded=false}) {
  const [jump,setJump]=useState(null);
  return <div className="evidence"><dl>
    <div><dt>Insurer</dt><dd>{term.insurer}</dd></div><div><dt>Policy number</dt><dd>{term.number}</dd></div>
    <div><dt>Coverage period</dt><dd>{dateLabel(term.starts)} – {dateLabel(term.ends)}</dd></div>
    <div><dt>Total premium</dt><dd>{money(term.paise)}</dd></div>
    {term.covers?.length>0 && <div><dt>Listed covers</dt><dd>{term.covers.join(', ')}</dd></div>}
  </dl>{term.periods?.length?<PeriodList periods={term.periods} onLocate={anchor=>setJump({...anchor})}
    calendar={recorded?kind=><CalendarLink id={term.id} kind={kind}/>:null}/>:<small>Only whole-policy dates are recorded for this certificate.</small>}
    <div className="actions"><FileLink id={term.doc_id}/>{recorded && !term.periods?.length && <CalendarLink id={term.id}/>}</div>
    <SavedPreview id={term.doc_id} jump={jump}/></div>;
}

function Thread({messages}) {
  return <ol className="thread">{messages.map(m=><li key={m.id} className={m.kind}>
    <div><strong>{m.kind==='ask'?'Staff correction':'Customer reply'}</strong><span> · {fieldLabels[m.field]}</span></div>
    <small>{m.author} · {timeLabel(m.at)}</small><p>{m.body}</p>
    {m.doc_id && <FileLink id={m.doc_id}>Certificate at this step</FileLink>}</li>)}</ol>;
}

function Conversation({record,request,staff,onChange}) {
  const [open,setOpen]=useState(false),[edit,setEdit]=useState(false),[field,setField]=useState('document'),[body,setBody]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const last=request.messages.at(-1), awaiting=waiting(request);
  async function send(fields) {
    await post('/requests/'+request.id+'/corrections',{message:body,field,fields,lastMessageId:last?.id || 0});
    setBody('');setOpen(false);setEdit(false);onChange(staff?'Correction requested.':'Your reply was sent to staff.');
  }
  async function submit(e) {
    e.preventDefault();setBusy(true);setError('');
    try{await send();}catch(err){setError(err.message);}finally{setBusy(false);}
  }
  const messageInput=<label>{staff?'What should the customer correct?':'Your reply'}
    <textarea rows="3" required minLength="2" maxLength="1000" value={body} onChange={e=>setBody(e.target.value)}/></label>;
  return <section className="conversation"><h3>Corrections</h3>
    {request.messages.length>0 && <Thread messages={request.messages}/>}
    {staff && awaiting && <p className="muted">Waiting for the customer’s reply.</p>}
    {staff && !awaiting && !open && <button className="secondary" onClick={()=>setOpen(true)}>Request a correction</button>}
    {!staff && awaiting && !edit && <button className="link" onClick={()=>setEdit(true)}>Include corrected fields or a replacement certificate</button>}
    {!staff && awaiting && edit ?
      <TermForm title="Reply with corrected details" submitLabel="Send corrected details" vehicle={record.plate} initial={request}
        previous={request.kind==='renewal'?record.terms[0]:null} history={record.terms} onSubmit={send} onCancel={()=>setEdit(false)}>{messageInput}</TermForm> :
      ((staff && open && !awaiting) || (!staff && awaiting)) && <form className="stack" onSubmit={submit}>
        {staff && <label>Detail to correct<select value={field} onChange={e=>setField(e.target.value)}>
          {Object.entries(fieldLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}
        {messageInput}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button className="primary" disabled={busy}>{busy?'Sending…':staff?'Send correction request':'Send reply'}</button>
          {staff && <button type="button" className="secondary" onClick={()=>setOpen(false)}>Cancel</button>}</div>
      </form>}
    {!staff && !awaiting && <p className="muted">{last?'Staff can now review your reply.':'Staff questions will appear here.'}</p>}
  </section>;
}

function Review({record,request,onChange}) {
  const [mode,setMode]=useState(''),[note,setNote]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const renewal=request.kind==='renewal';
  async function send(status,fields={}) {
    await post('/requests/'+request.id+'/decision',{...fields,status,note,reviewed:status==='approved',
      lastMessageId:request.messages.at(-1)?.id || 0});
    onChange(status==='approved'?'Policy record approved.':'Request declined. The customer can see your reason.');
  }
  async function decline(e) {
    e.preventDefault();setBusy(true);setError('');
    try{await send('declined');}catch(err){setError(err.message);}finally{setBusy(false);}
  }
  if(mode==='approved')return <TermForm title={renewal?'Review the renewed term':'Verify submitted fields'} vehicle={record.plate}
    initial={request} previous={renewal?record.terms[0]:null} history={record.terms} locked={!renewal} staff
    submitLabel={renewal?'Approve and record renewal':'Confirm approval'} onCancel={()=>setMode('')} onSubmit={fields=>send('approved',fields)}>
    <label>Review note (optional)<input value={note} maxLength="500" onChange={e=>setNote(e.target.value)}/></label></TermForm>;
  return <section className="review-box"><h3>Staff decision</h3>
    {mode==='' ? <div className="actions"><button className="primary" disabled={waiting(request)} onClick={()=>setMode('approved')}>{renewal?'Add renewed certificate':'Review for approval'}</button>
      <button className="secondary" onClick={()=>setMode('declined')}>Decline request</button></div> :
      <form onSubmit={decline} className="stack"><label>Reason shown to the customer<input required minLength="3" maxLength="500" value={note} onChange={e=>setNote(e.target.value)}/></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button className="primary" disabled={busy}>Confirm decline</button>
          <button type="button" className="secondary" onClick={()=>setMode('')}>Cancel</button></div></form>}
  </section>;
}
export function PolicyDetail({record,staff,user,onBack,onEnrol,onChange}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pending=pendingFor(record),isOwner=record.owner_id===user.id;
  const revision=pending?.id+'-'+(pending?.messages.at(-1)?.id || 0);
  async function renew() {
    setBusy(true);setError('');
    try{await post('/policies/'+record.id+'/renewals',{});onChange('Renewal request sent to staff.');}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <section className="card"><button className="link" onClick={onBack}>← All vehicles</button>
    <div className="section-title detail-title"><h2>{record.plate}</h2><span className="chip">{coverage(record.terms)}</span></div>
    {!isOwner && <p className="muted">Customer · {record.owner_name}</p>}
    {pending && <><div className="inbox"><strong>{kindName[pending.kind]} · {waiting(pending)?'Correction requested':'Awaiting review'}</strong>
      <small>Submitted {timeLabel(pending.created_at)}</small>
      {pending.doc_id ? <Evidence term={pending}/> : <p>Staff can record the new term once the insurer issues the renewed certificate.</p>}
      {pending.kind==='renewal' && pending.doc_id && <Comparison previous={record.terms[0]} next={pending} draft history={record.terms}/>}
    </div>
      {(isOwner || pending.canReview)?<Conversation key={'conversation'+revision} record={record} request={pending} staff={pending.canReview} onChange={onChange}/>:
       <><p className="muted">Assigned reviewer · {pending.assignee || 'Awaiting assignment'}</p>{pending.messages.length>0 && <Thread messages={pending.messages}/>}</>}
      {pending.canReview && <Review key={'review'+revision} request={pending} record={record} onChange={onChange}/>}</>}
    {(isOwner || record.fleet_role==='manager') && !pending && <div className="actions">{record.terms.length>0
      ? <button className="primary" disabled={busy} onClick={renew}>{busy?'Sending…':'Request renewal'}</button>
      : isOwner && <button className="primary" onClick={onEnrol}>Resubmit existing policy</button>}</div>}
    {error && <p role="alert" className="error">{error}</p>}
    {record.terms.some(t=>t.periods?.length) && <section className="cover-timeline"><h3>Cover timeline</h3>
      {coverSummary(record.terms,currentDate()).map(({kind,period,status})=><p key={kind}><strong>{coverLabel(kind)}</strong> · {status}
        <small>{dateLabel(period.starts)} – {dateLabel(period.ends)}</small></p>)}</section>}
    <h3 className="subhead">Recorded terms</h3>{record.terms.length===0 && <p className="muted">Staff-approved terms will appear here.</p>}
    {record.terms.map((t,i)=><div className="term" key={t.id}><Evidence term={t} recorded/>
      {record.terms[i+1] && <Comparison previous={record.terms[i+1]} next={t} history={record.terms.slice(i+1)}/>}</div>)}
    <h3 className="subhead">Request history</h3>
    {record.requests.map(r=><details className="history" key={r.id} open={r.status==='declined'?true:undefined}>
      <summary>{kindName[r.kind]} · {stateName[r.status]}<small>{timeLabel(r.created_at)}</small></summary>
      <p>Submitted {timeLabel(r.created_at)}.{r.decided_at?' Reviewed by '+r.reviewer+' on '+timeLabel(r.decided_at)+'.':''}</p>
      {r.note && <p><strong>Review note</strong><br/>{r.note}</p>}
      {r.doc_id && <FileLink id={r.doc_id}>Submitted certificate</FileLink>}
      {r.messages.length>0 && <Thread messages={r.messages}/>}
    </details>)}
  </section>;
}
export function PolicyList({policies,staff,select,newPolicy}) {
  const [filter,setFilter]=useState('all'),[search,setSearch]=useState('');
  const filtered=policies.filter(p=>(filter==='all'||pendingFor(p)) && (p.plate+' '+p.owner_name).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>Number(Boolean(pendingFor(b)))-Number(Boolean(pendingFor(a))));
  return <section className="card"><div className="section-title"><h2>{staff?'Vehicle review queue':'Your vehicles'}</h2>
    {!staff && <button className="primary" onClick={newPolicy}>Add existing policy</button>}</div>
    {policies.length===0 ? <div className="empty"><h3>{staff?'Your review queue is empty':'Add your first certificate'}</h3>
      <p>{staff?'Customer submissions will appear here automatically.':'Have the insurer-issued policy summary ready.'}</p></div> :
      <><div className="filters"><label>Find a vehicle<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <label>Show<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All vehicles</option><option value="pending">Pending review</option></select></label></div>
      {filtered.length===0 && <p className="empty">No records match this search.</p>}
      <div className="vehicle-list">{filtered.map(p=><button key={p.id} className="vehicle-row" onClick={()=>select(p.id)}>
        <span><strong>{p.plate}</strong><small>{staff?p.owner_name:p.terms[0]?.insurer || 'Submitted policy'}</small></span>
        <span className={'chip '+(pendingFor(p)?'amber':'')}>{waiting(pendingFor(p))?(staff?'Waiting for customer':'Reply requested'):pendingFor(p)?'Pending review':coverage(p.terms)}</span>
        <span aria-hidden="true">→</span></button>)}</div></>}
  </section>;
}
