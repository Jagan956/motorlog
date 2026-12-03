import { useEffect, useState } from 'react';
import { api, currentDate, dateLabel, money } from './api.js';
import {coverLabel} from './term-math.mjs';
import { compareTerms, comparePeriods,expiryWatchlist } from './term-math.mjs';

export const fieldLabels = {plate:'Vehicle registration',insurer:'Insurer name',number:'Policy number',
  premium:'Total premium',starts:'Coverage start',ends:'Coverage end',covers:'Listed covers',document:'Certificate',other:'Other detail'};

export function CalendarLink({id,kind}) {
  return <a className="file-link" href={'/api/terms/'+encodeURIComponent(id)+'/reminder.ics'+(kind?'?cover='+encodeURIComponent(kind):'')} download>Download calendar reminder</a>;
}

export function Comparison({previous,next,draft=false,history}) {
  if (!previous || !next) return null;
  const {gap,delta,percent,absent} = compareTerms(previous,next);
  const date = value=>value ? dateLabel(value) : '—';
  const premium = value=>Number.isSafeInteger(value) ? money(value) : '—';
  const oldTerms=history || [previous];
  const renewed=new Set((next.periods || []).map(p=>p.kind));
  const carried=new Map();
  if(renewed.size) for(const term of oldTerms) for(const p of term.periods || []) {
    if(!renewed.has(p.kind) && p.starts<=next.starts && p.ends>=next.starts && (!carried.has(p.kind) || carried.get(p.kind)<p.ends)) carried.set(p.kind,p.ends);
  }
  const rows = [
    ['Insurer',previous.insurer,next.insurer],['Policy number',previous.number,next.number],
    ['Start',date(previous.starts),date(next.starts)],['Expiry',date(previous.ends),date(next.ends)],
    ['Total premium',premium(previous.paise),premium(next.paise)],
    ['Listed covers',previous.covers?.join(', ') || 'Unspecified',next.covers?.join(', ') || 'Unspecified']
  ];
  return <section className="comparison"><h3>Renewal comparison</h3>
    <div className="table-wrap"><table><thead><tr><th>Detail</th><th>Previous term</th><th>{draft?'Proposed renewal':'Renewed term'}</th></tr></thead>
      <tbody>{rows.map(([key,a,b])=><tr key={key}><th scope="row">{key}</th><td>{a || '—'}</td><td>{b || '—'}</td></tr>)}</tbody></table></div>
    <div className="compare-summary"><p><strong>{renewed.size?'Certificate premium change':'Premium change'}</strong> {delta===null?'Enter the new premium.':delta===0?'No change':
      (delta>0?'Increase of ':'Decrease of ')+money(Math.abs(delta))+(percent===null?'':' ('+Math.abs(percent).toFixed(1)+'%)')}</p>
       {next.periods?.length ? comparePeriods(history || [previous],next).map(p=><p key={p.kind}><strong>{coverLabel(p.kind)}</strong>
        {p.gap===null?'First recorded dates for this cover':!Number.isFinite(p.gap)?'Enter the cover dates':p.gap===0?'Continuous cover':p.gap<0?'Dates overlap this same cover':p.gap+' uncovered days'}</p>) : <p><strong>Coverage gap</strong> {gap===null?'Enter the renewal start date.':gap===0?'Continuous coverage':gap<0?
        'Dates overlap. Check the renewal start date.':gap+' uncovered '+(gap===1?'day':'days')+' between terms'}</p>}
      {renewed.size>0?<p><strong>Other active covers</strong>{carried.size?[...carried].map(([kind,ends])=>coverLabel(kind)+' through '+date(ends)).join(', '):'No other confirmed active cover on record for the new start date.'}</p>:
      <p><strong>Cover changes</strong> {absent===null?'Record both cover lists to compare benefits.':absent.length?
        'Previously listed, absent from the renewal list: '+absent.join(', '):'All previously listed covers appear in the renewal list.'}</p>}</div>
  </section>;
}

export function Watchlist({policies,staff,onOpen}) {
  const rows = expiryWatchlist(policies,currentDate());
  return <section className="card"><h2>30-day expiry watchlist</h2><p className="muted">Approved terms expiring today or in the next 30 days, by India time. A continuous approved renewal clears the earlier expiry.</p>
    {!rows.length ? <p className="empty">No recorded terms need a renewal reminder in this window.</p> :
      <div className="table-wrap"><table><thead><tr><th>Vehicle</th><th>Cover</th><th>Expiry</th><th>Time left</th><th>7-day alert</th></tr></thead>
        <tbody>{rows.map(({policy,term,period,days})=><tr key={term.id+period.kind}><th scope="row"><button className="link" onClick={()=>onOpen(policy.id)}>{policy.plate}</button>
          {staff && <small>{policy.owner_name}</small>}</th><td>{coverLabel(period.kind) || 'Recorded policy'}</td><td>{dateLabel(period.ends)}</td><td>{days===0?'Today':days===1?'1 day':days+' days'}</td><td><CalendarLink id={term.id} kind={period.kind}/></td></tr>)}</tbody></table></div>}
  </section>;
}
export function Accuracy({revision}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[source,setSource]=useState('fields');
  useEffect(()=>{
    let live=true;
    api('/review/accuracy').then(x=>{if(live){setData(x);setError('');}}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[revision]);
  const scores=data?.[source];
  const rate=(n,total)=>total ? (100*n/total).toFixed(1)+'%' : '—';
  return <section className="card"><h2>OCR accuracy</h2><p className="muted">Read accuracy measures correct suggestions. Success per review also counts fields the reader missed.</p>
    <label className="score-filter">Reading source<select value={source} onChange={e=>setSource(e.target.value)}>
      <option value="fields">All certificate reads</option><option value="ocr">Scanned text (OCR)</option><option value="pdf">Embedded PDF text</option></select></label>
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p>Loading review counts…</p>}
    {scores && <>{scores.every(f=>f.correct+f.corrected+f.missing===0) && <p className="empty">No confirmed reviews for this source yet. Approve a certificate after checking its fields to start measuring accuracy.</p>}
      <div className="table-wrap"><table><thead><tr><th>Field</th><th>Correct</th><th>Corrected</th><th>Missing</th><th>Read accuracy</th><th>Success per review</th></tr></thead>
        <tbody>{scores.map(f=><tr key={f.field}><th scope="row">{fieldLabels[f.field]}</th><td>{f.correct}</td><td>{f.corrected}</td><td>{f.missing}</td>
          <td>{rate(f.correct,f.correct+f.corrected)}</td><td>{rate(f.correct,f.correct+f.corrected+f.missing)}</td></tr>)}</tbody></table></div>
      <p className="muted hint-note">Review hints appear on certificates once a field has at least five confirmed reads and two corrections, and the model flags the current reading for a closer look.</p></>}
  </section>;
}
