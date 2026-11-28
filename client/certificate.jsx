import { useEffect, useState } from 'react';
import { api, timeLabel } from './api.js';

export const emptyFields = {plate:'',insurer:'',number:'',starts:'',ends:'',premium:''};
export function FileLink({id,children='Download certificate'}) {
  return id ? <a className="file-link" href={'/api/documents/'+encodeURIComponent(id)+'/file'} download>{children}</a> : null;
}
export function DocumentPicker({onPick}) {
  const [docs,setDocs]=useState([]), [selected,setSelected]=useState('');
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    api('/documents').then(list=>{if(active)setDocs(list);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[]);
  function choose(doc) { setSelected(doc?.id || ''); onPick(doc || null); }
  async function upload(e) {
    const file=e.target.files[0]; e.target.value='';
    if (!file) return;
    choose(null);
    if (file.size>6*1024*1024) {setError('Choose a file of up to 6 MiB.');return;}
    const type=({'pdf':'application/pdf','jpg':'image/jpeg','jpeg':'image/jpeg','png':'image/png'})[file.name.split('.').pop().toLowerCase()] || file.type;
    setBusy(true);setError('');
    try {
      const doc=await api('/documents',{method:'POST',headers:{'Content-Type':type,'X-File-Name':encodeURIComponent(file.name)},body:file});
      setDocs(list=>[doc,...list.filter(x=>x.id!==doc.id)]); choose(doc);
    } catch(err) {setError(err.message);}
    finally {setBusy(false);}
  }
  const doc=docs.find(d=>d.id===selected);
  return <div className="reader"><div className="section-title"><h3>Certificate reader</h3><span className="chip">AI · OCR</span></div>
    <label>Upload a certificate<input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={upload} disabled={busy}/></label>
    <small>English PDF, PNG or JPEG · 6 MiB max · Reads the first page</small>
    {docs.length>0 && <label>Or choose a saved document<select disabled={busy} value={selected} onChange={e=>choose(docs.find(x=>x.id===e.target.value))}>
      <option value="">Select a document</option>{docs.map(x=><option key={x.id} value={x.id}>{x.filename} · {timeLabel(x.createdAt)}</option>)}</select></label>}
    {busy && <p role="status">Reading your certificate…</p>}
    {doc && <p role="status"><strong>{doc.filename}</strong>{doc.analysis.method && ' · '+doc.analysis.method}<br/>{doc.analysis.message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
export function TermForm({title,submitLabel,onSubmit,onCancel,vehicle=''}) {
  const [fields,setFields]=useState({...emptyFields,plate:vehicle});
  const [doc,setDoc]=useState(null),[checked,setChecked]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  function pick(next) {
    setDoc(next);setFields({...emptyFields,plate:vehicle,...(next?.analysis.fields || {})});
    setChecked(false);setError('');
  }
  const items=[
    ['plate','Vehicle registration','text'],['insurer','Insurer name','text'],['number','Policy number','text'],
    ['premium','Total premium (₹)','number'],['starts','Coverage start','date'],['ends','Coverage end','date']
  ];
  async function submit(e) {
    e.preventDefault();
    if (!doc || !checked) {setError('Choose a certificate and check the details before submitting.');return;}
    setBusy(true);setError('');
    try {await onSubmit({...fields,docId:doc.id});}
    catch(err){setError(err.message);}
    finally{setBusy(false);}
  }
  return <section className="card form-card"><h2>{title}</h2>
    <p className="muted">{vehicle?'Use the newly issued certificate for '+vehicle+'.':'Upload the existing insurer-issued policy, then check the details read from the document.'}</p>
    <form onSubmit={submit} className="stack"><DocumentPicker onPick={pick}/>
      <div className="fields">{items.map(([key,label,type])=><label key={key}>{label}
        <input required type={type} min={type==='number'?'0':key==='ends'?fields.starts||undefined:undefined}
          step={type==='number'?'0.01':undefined} maxLength={key==='insurer'?120:key==='plate'?22:key==='number'?80:undefined}
          value={fields[key]} onChange={e=>{setFields({...fields,[key]:e.target.value});setChecked(false);}}/>
      </label>)}</div>
      <label className="check"><input type="checkbox" required checked={checked} onChange={e=>setChecked(e.target.checked)}/>I checked these details against the uploaded certificate.</label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="primary" disabled={busy || !doc}>{busy?'Saving…':submitLabel}</button>
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button></div>
    </form></section>;
}
export function Documents() {
  const [docs,setDocs]=useState(null),[error,setError]=useState('');
  useEffect(()=>{let live=true;api('/documents').then(x=>{if(live)setDocs(x);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};},[]);
  return <section className="card"><h2>My documents</h2><p className="muted">Files saved to your account when you use the certificate reader.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {docs===null && !error && <p>Loading documents…</p>}
    {docs?.length===0 && <p className="empty">Your first certificate will appear here after you upload it.</p>}
    {docs?.map(d=><div className="doc-row" key={d.id}><div><strong>{d.filename}</strong><small>{timeLabel(d.createdAt)}</small></div><FileLink id={d.id}>Download</FileLink></div>)}
  </section>;
}
