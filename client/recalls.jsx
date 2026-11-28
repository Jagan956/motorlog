import { useState } from 'react';
import { api, timeLabel } from './api.js';
export default function Recalls() {
  const [busy,setBusy]=useState(false),[data,setData]=useState(null),[error,setError]=useState('');
  async function search(e) {
    e.preventDefault(); const params=new URLSearchParams(new FormData(e.currentTarget));
    setBusy(true);setError('');setData(null);
    try {setData(await api('/recalls?'+params));} catch(err){setError(err.message);} finally {setBusy(false);}
  }
  return <section className="card"><h2>U.S. vehicle recalls</h2>
    <p className="muted">Search NHTSA by U.S. model year, make and model. This public feed covers model-level recalls. Indian registration and insurance records are outside its scope.</p>
    <form className="stack" onSubmit={search}><div className="fields">
      <label>Make<input required name="make" maxLength="50"/></label>
      <label>Model<input required name="model" maxLength="70"/></label>
      <label>Model year<input required type="number" name="year" min="1900" max={new Date().getFullYear()+1}/></label></div>
      <div><button className="primary" disabled={busy}>{busy?'Contacting NHTSA…':'Search live records'}</button></div></form>
    {error && <p className="error" role="alert">{error}</p>}
    {data && <div aria-live="polite" className="result"><h3>{data.recalls.length} matching recall{data.recalls.length===1?'':'s'}</h3>
      <p className="muted">{data.year} {data.make} {data.model} · Checked {timeLabel(data.checkedAt)}</p>
      {data.recalls.map((r,i)=><details key={r.campaign+'-'+i}><summary>{r.campaign} · {r.component}</summary><p>{r.summary}</p>{r.remedy && <p><strong>Manufacturer remedy</strong><br/>{r.remedy}</p>}</details>)}
      <a href={data.source} target="_blank" rel="noreferrer">Open official response</a></div>}
  </section>;
}
