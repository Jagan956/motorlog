import {useEffect,useState} from 'react';
import {api,post} from './api.js';
import {fieldLabels} from './insights.jsx';

const keys=['plate','insurer','number','starts','ends','premium'];
function Results({report}) {
  const all=Object.values(report.fields).reduce((sum,f)=>({h:sum.h+f.hinted,c:sum.c+f.caught,e:sum.e+f.corrected}),{h:0,c:0,e:0});
  return <div className="workspace-tools"><h3>Results from {report.sampleSize} {report.sampleSize===1?'document':'documents'}</h3>
    <div className="stats"><div><span>Marksheets accepted</span><strong>{report.acceptedMarksheets} / {report.marksheets}</strong></div>
      <div><span>Genuine policies rejected</span><strong>{report.rejectedPolicies} / {report.policies}</strong></div>
      <div><span>Other documents accepted</span><strong>{report.acceptedOther} / {report.other}</strong></div></div>
    <p>Hints flagged {all.h} readings. Of {all.e} incorrect suggested values, {all.c} received a hint.</p>
    <div className="table-wrap"><table><thead><tr><th>Field</th><th>Checked</th><th>Correct</th><th>Wrong</th><th>Missing</th><th>Hints</th><th>Errors caught</th></tr></thead>
      <tbody>{Object.entries(report.fields).map(([k,v])=><tr key={k}><th>{fieldLabels[k]}</th>{['checked','correct','corrected','missing','hinted','caught'].map(n=><td key={n}>{v[n]}</td>)}</tr>)}</tbody></table></div>
    <small>{report.reader_version} · {report.partition==='holdout'?'Held-out documents':'Development documents'}</small></div>;
}
export function PublicEvaluation({id}) {
  const [report,setReport]=useState(null),[error,setError]=useState('');
  useEffect(()=>{api('/evaluations/'+id+'/published').then(setReport).catch(e=>setError(e.message));},[id]);
  return <div className="wrap"><section className="card workspace-tools"><h1>MotorLog evaluation</h1>
    {error?<p role="alert">{error}</p>:report?<Results report={report}/>:<p>Opening report…</p>}</section></div>;
}
export default function Evaluation(){
  const [runs,setRuns]=useState([]),[id,setId]=useState(''),[report,setReport]=useState(null),[revision,setRevision]=useState(0);
  const [label,setLabel]=useState('policy'),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;api('/evaluations').then(data=>{if(active)setRuns(data);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[revision]);
  useEffect(()=>{let active=true;setReport(null);if(id)api('/evaluations/'+id).then(r=>{if(active)setReport(r);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[id,revision]);
  async function run(fn) {setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function sendFile(e,path,message) {
    e.preventDefault();const form=e.currentTarget,body=new FormData(form);
    await run(async()=>{await api(path,{method:'POST',body});form.reset();setLabel('policy');setNotice(message);setRevision(n=>n+1);});
  }
  function fileInputs(){return <><label>Private document<input type="file" name="file" required accept=".pdf,.jpg,.jpeg,.png"/></label>
    <label className="check"><input type="checkbox" name="permission" value="yes" required/>I have permission to test this real document.</label></>;}
  return <section className="card workspace-tools"><h2>AI evaluation</h2>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p className="notice" role="status">{notice}</p>}
    <details><summary>Set aside a private test document</summary><p>Reserve documents before tuning. MotorLog keeps a file fingerprint to keep these cases separate. Keep the originals and checked answers in your private set.</p>
      <form className="stack" onSubmit={e=>sendFile(e,'/evaluations/holdout','File reserved for held-out evaluation.')}>{fileInputs()}<button disabled={busy} className="secondary">Reserve for held-out testing</button></form></details>
    <details open={!runs.length || undefined}><summary>Start an evaluation</summary>
      <form className="stack" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);run(async()=>{
        const v=await post('/evaluations',{title:f.get('title'),partition:f.get('partition')});setId(v.id);setRevision(n=>n+1);});}}>
        <label>Run name<input name="title" required minLength="2" maxLength="80"/></label><label>Set<select name="partition">
          <option value="holdout">Held-out documents</option><option value="development">Development documents</option></select></label>
        <button className="secondary" disabled={busy}>Start with current review model</button></form></details>
    {!!runs.length && <label>Evaluation run<select value={id} onChange={e=>setId(e.target.value)}><option value="">Choose a run</option>{runs.map(r=><option value={r.id} key={r.id}>{r.title}{r.published_at?' · published':''}</option>)}</select></label>}
    {report && <><Results report={report}/>
      {!report.published_at && <form className="stack" onSubmit={e=>sendFile(e,'/evaluations/'+id+'/cases','Private case evaluated and counted.')}>
        <h3>Add a checked case</h3>{fileInputs()}<label>Actual document type<select name="label" value={label} onChange={e=>setLabel(e.target.value)}>
          <option value="policy">Genuine motor policy</option><option value="marksheet">Academic marksheet</option><option value="other">Other document</option></select></label>
        {label==='policy' && <><small>Enter the values you checked on the original. Leave an unknown field empty to exclude it from field scoring.</small><div className="fields">{keys.map(key=><label key={key}>Checked {fieldLabels[key].toLowerCase()}<input name={key}
          type={['starts','ends'].includes(key)?'date':key==='premium'?'number':'text'} step={key==='premium'?'0.01':undefined}/></label>)}</div></>}
        <button className="primary" disabled={busy}>{busy?'Working…':'Evaluate this document'}</button></form>}
      {report.partition==='holdout' && (report.published_at?<a className="file-link" href={'/evaluation/'+id} target="_blank" rel="noreferrer">Open public counts and sample size</a>:
        <details><summary>Publish results</summary><p>Publishing closes this run and makes its aggregate counts available by link.</p>
        <button className="secondary" disabled={!report.sampleSize || busy} onClick={()=>run(async()=>{await post('/evaluations/'+id+'/publish',{});setRevision(n=>n+1);})}>Publish aggregate counts</button></details>)}
    </>}</section>;
}
