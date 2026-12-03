import {CoverEditor} from './covers.jsx';
import PassageSearch from './passage-search.jsx';
import {useDraftProgress} from './draft-progress.jsx';
import { useEffect, useRef, useState } from 'react';
import { api, timeLabel } from './api.js';
import { Comparison, fieldLabels } from './insights.jsx';

const keys = ['plate','insurer','number','premium','starts','ends'];
const emptyFields = {plate:'',insurer:'',number:'',starts:'',ends:'',premium:'',covers:'',periods:[]};
function initialFields(record,vehicle) {
  if (!record?.doc_id) return {...emptyFields,plate:vehicle};
  return {plate:vehicle,insurer:record.insurer || '',number:record.number || '',starts:record.starts || '',
    ends:record.ends || '',premium:record.paise==null?'':(record.paise/100).toFixed(2),covers:(record.covers || []).join(', '),periods:record.periods || []};
}
export function FileLink({id,children='Download certificate'}) {
  return id ? <a className="file-link" href={'/api/documents/'+encodeURIComponent(id)+'/file'} download>{children}</a> : null;
}

function Preview({doc,selected,onSelect,mark,onMark,onCancelMark}) {
  const [page,setPage]=useState(1),[failed,setFailed]=useState(''),[retry,setRetry]=useState(0);
  const analysis=doc.analysis, anchor=selected?.anchor || analysis.anchors?.[selected?.key];
  const drag=useRef(null);
  useEffect(()=>{if(anchor)setPage(anchor.page);},[selected,anchor]);
  const src='/api/documents/'+doc.id+'/preview/'+page+'?v='+retry;
  const box=anchor?.page===page ? anchor.box : null;
  function navigate(next){onSelect(null);setPage(next);}
  function point(e){
    const rect=e.currentTarget.getBoundingClientRect();
    const clamp=v=>Math.max(0,Math.min(1,v));
    return [clamp((e.clientX-rect.left)/rect.width),clamp((e.clientY-rect.top)/rect.height)];
  }
  function startBox(e){if(!mark)return;e.currentTarget.setPointerCapture(e.pointerId);drag.current=point(e);}
  function endBox(e){
    if(!drag.current || !mark)return;
    const [x1,y1]=drag.current,[x2,y2]=point(e);drag.current=null;
    const w=Math.abs(x2-x1),h=Math.abs(y2-y1);
    if(w>.003 && h>.003)onMark({page,box:[Math.min(x1,x2),Math.min(y1,y2),w,h]});
  }
  return <div className="preview-panel">
    <div className="section-title"><h3>Certificate preview</h3><FileLink id={doc.id}>Download original</FileLink></div>
    <small>{doc.filename}</small>
    <div className="page-controls"><button type="button" className="secondary" disabled={page<=1} aria-label="Previous page" onClick={()=>navigate(page-1)}>←</button>
      <span aria-live="polite">Page {page} of {analysis.pageCount || 1}</span>
      <button type="button" className="secondary" disabled={page >= (analysis.pageCount || 1)} aria-label="Next page" onClick={()=>navigate(page+1)}>→</button></div>
    {mark && <p role="status" className="notice">Drag a box around the date or select its wording using search. {box && <button type="button" className="link" onClick={()=>onMark(anchor)}>Use highlighted wording</button>} <button type="button" className="link" onClick={onCancelMark}>Cancel marking</button></p>}
    {failed===src ? <div className="error" role="alert">Preview unavailable. <button type="button" className="link" onClick={()=>setRetry(n=>n+1)}>Retry preview</button></div> :
      <div className="page-window"><div className={mark?"paper marking":"paper"} onPointerDown={startBox} onPointerUp={endBox} onPointerCancel={()=>{drag.current=null;}}>
        <img draggable="false" src={src} alt={'Certificate page '+page} onError={()=>setFailed(src)}/>
        {box && <svg className="overlay" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <rect x={box[0]*1000} y={box[1]*1000} width={box[2]*1000} height={box[3]*1000} vectorEffect="non-scaling-stroke"/>
        </svg>}</div></div>}
    {Object.keys(analysis.anchors || {}).length>0 && <><p className="muted">Select an extracted value to highlight its source.</p>
      <div className="source-values">{keys.filter(k=>analysis.anchors[k]).map(k=>
        <button type="button" key={k} aria-pressed={selected?.key===k} onClick={()=>onSelect({key:k})}>
          <span>{fieldLabels[k]}</span><strong>{analysis.fields[k]}</strong></button>)}</div></>}
    {analysis.eligible && <PassageSearch id={doc.id} onLocate={anchor=>onSelect({anchor})}/>}
    {analysis.eligible===false && <p className="error" role="alert">{analysis.message}</p>}
    {doc.hints?.length>0 && <div className="review-hints"><h4>Learned review hints</h4><ul>{doc.hints.map(h=><li key={h.field}>
      <button type="button" className="link" onClick={()=>onSelect({key:h.field})}>{fieldLabels[h.field]}</button>
      {' '}needs a closer look. Staff corrected {h.corrections} of {h.reviewed} previous reads for this field.</li>)}</ul></div>}
  </div>;
}

export function SavedPreview({id,jump}) {
  const [open,setOpen]=useState(false),[doc,setDoc]=useState(null),[selected,setSelected]=useState(null),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    if(open) {
      setError('');
      api('/documents/'+id).then(d=>{if(active)setDoc(d);}).catch(e=>{if(active)setError(e.message);});
    }
    return ()=>{active=false;};
  },[id,open]);
  useEffect(()=>{if(jump){setOpen(true);setSelected({anchor:jump});}},[jump]);
  if (!id) return null;
  return <div className="saved-preview"><button type="button" className="link" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Close preview':'Preview certificate'}</button>
    {open && (error ? <p className="error" role="alert">{error}</p> : doc?.id===id ? <Preview doc={doc} selected={selected} onSelect={setSelected}/> : <p role="status">Opening certificate…</p>)}</div>;
}

function DocumentPicker({onPick,selected,disabled,draftMode}) {
  const [docs,setDocs]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    api('/documents').then(list=>{if(active)setDocs(list);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[]);
  async function choose(id,file) {
    setError('');
    setBusy(true);
    try {
      await onPick(null);
      if (!id && !file) return;
      const key=draftMode?crypto.randomUUID():null;
      let draft=null;
      if(file) {
        if(file.size>6*1024*1024)throw Error('Choose a file of up to 6 MiB.');
        const type=({pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png'})[file.name.split('.').pop().toLowerCase()] || file.type;
        const uploaded=await api('/documents',{method:'POST',headers:{'Content-Type':type,'X-File-Name':encodeURIComponent(file.name),...(key?{'X-Policy-Draft':key}:{})},body:file});
        draft=uploaded.draft;id=uploaded.id;setDocs(prev=>[uploaded,...prev.filter(d=>d.id!==id)]);
      }
      const doc=await api('/documents/'+id);
      if(!doc.analysis.eligible)throw Error(doc.analysis.message);
      if(key && !draft)draft=await api('/drafts',{method:'POST',json:{id:key,docId:doc.id}});
      await onPick(doc,draft);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  const usable=docs.filter(d=>!d.removalPending && d.analysis?.eligible!==false);
  return <div className="reader"><h3>Certificate reader</h3>
    <label>Upload a certificate<input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>{const file=e.target.files[0];e.target.value='';if(file)choose('',file);}} disabled={busy||disabled}/></label>
    <small>English PDF, PNG or JPEG · 6 MiB max · Reads the first three pages</small>
    {usable.length>0 && <label>Or choose a saved document<select disabled={busy||disabled} value={usable.some(d=>d.id===selected)?selected:''} onChange={e=>choose(e.target.value)}>
      <option value="">Select a document</option>{usable.map(d=><option key={d.id} value={d.id}>{d.filename} · {timeLabel(d.createdAt)}</option>)}</select></label>}
    {busy && <p role="status">Checking the certificate…</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}

export function TermForm({title,submitLabel,onSubmit,onCancel,vehicle='',initial,previous,locked=false,staff=false,children,draftMode=false,resume,history}) {
  const [fields,setFields]=useState(()=>resume?{...emptyFields,...resume.fields}:initialFields(initial,vehicle));
  const progress=useDraftProgress(resume),[mark,setMark]=useState(null);
  const fileId=resume?.doc_id || initial?.doc_id;
  const [doc,setDoc]=useState(null),[selected,setSelected]=useState(null),[checked,setChecked]=useState(false);
  const [busy,setBusy]=useState(false),[opening,setOpening]=useState(Boolean(fileId)),[error,setError]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>{
    let active=true;
    if(fileId){
      setOpening(true);
      api('/documents/'+fileId).then(d=>{if(active){setDoc(d);setError('');}})
        .catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setOpening(false);});
    }
    return ()=>{active=false;};
  },[fileId,reload]);
  async function pick(next,draft) {
    if(!next){
      setChecked(false);
      await progress.flush();progress.start(null);
      setDoc(null);setFields({...emptyFields,plate:vehicle});setSelected(null);setMark(null);return;
    }
    progress.start(draft);setMark(null);
    setDoc(next);setFields({...emptyFields,plate:vehicle,...next.analysis.fields,periods:next.analysis.periods || [],...draft?.fields});
    setSelected(null);setChecked(false);setError('');
  }
  function update(key,value){const next={...fields,[key]:value};setFields(next);progress.edited(next);setChecked(false);}
  function markDate(anchor){
    update('periods',fields.periods.map(p=>p.kind===mark.kind?{...p,evidence:{...p.evidence,[mark.key]:anchor}}:p));
    setSelected({anchor});setMark(null);
  }
  async function submit(e) {
    e.preventDefault();
    if (!doc?.analysis.eligible || !checked) {setError('Choose an eligible certificate and verify the details.');return;}
    setBusy(true);setError('');
    try {
      const current=await progress.flush();
      await onSubmit({...fields,docId:doc.id,...(current?{draftId:current.id,revision:current.revision}:{})});
    }
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  const proposed={...fields,paise:/^\d+(?:\.\d{1,2})?$/.test(fields.premium)?Math.round(Number(fields.premium)*100):null,
    covers:fields.covers.split(',').map(s=>s.trim()).filter(Boolean)};
  return <section className="card form-card"><h2>{title}</h2>
    <p className="muted">{locked?'Check the submitted values against the original. You can correct them before approval.':
      previous?'Use the newly issued certificate and check it against the previous term.':'Use the insurer-issued policy summary to verify these details.'}</p>
    <form onSubmit={submit} className="stack">
      {!locked && <DocumentPicker draftMode={draftMode} onPick={pick} selected={doc?.id || ''} disabled={opening||busy}/>}
      {opening && <p role="status">Opening submitted certificate…</p>}
      <div className={'review-layout'+(doc?' has-page':'')}>
        {doc && <Preview key={doc.id} doc={doc} selected={selected} onSelect={setSelected} mark={mark} onMark={markDate} onCancelMark={()=>setMark(null)}/>}
        <div className="fields">{keys.map(key=>{
          const type=key==='starts'||key==='ends'?'date':key==='premium'?'number':'text';
          return <label key={key}>{fieldLabels[key]}{key==='premium'?' (₹)':''}
            <input required disabled={busy || opening || !doc?.analysis.eligible} type={type} min={type==='number'?'0':key==='ends'?fields.starts || undefined:undefined}
              step={type==='number'?'0.01':undefined} maxLength={key==='insurer'?120:key==='plate'?22:key==='number'?80:undefined}
              value={fields[key]} onFocus={()=>{if(doc?.analysis.anchors?.[key])setSelected({key});}} onChange={e=>update(key,e.target.value)}/>
          </label>;
        })}<label className="full-width">Listed covers (optional)<input disabled={busy || opening || !doc?.analysis.eligible} maxLength="500" value={fields.covers} onChange={e=>update('covers',e.target.value)} placeholder="Copy the cover names, separated by commas"/></label></div>
      </div>
      {doc?.analysis.eligible && <CoverEditor disabled={busy} periods={fields.periods} onChange={v=>update('periods',v)}
        onLocate={anchor=>setSelected({anchor})} onMark={(kind,key)=>{setMark({kind,key});setSelected(null);}}/>}
      {draftMode && progress.state && <div className="actions"><small role="status">Draft · {progress.state}</small>
        <button type="button" className="link" onClick={()=>progress.flush().catch(e=>setError(e.message))}>Save progress</button></div>}
      {previous && <Comparison previous={previous} next={proposed} history={history} draft/>}
      {children}
      <label className="check"><input type="checkbox" required disabled={busy || opening || !doc?.analysis.eligible} checked={checked} onChange={e=>setChecked(e.target.checked)}/>
        {staff?'I verified all six final values against the certificate. Use this review for OCR accuracy and review hints.':'I checked these details against the uploaded certificate.'}</label>
      {error && <p className="error" role="alert">{error} {fileId && !doc && <button type="button" className="link" onClick={()=>setReload(n=>n+1)}>Retry</button>}</p>}
      <div className="actions"><button className="primary" disabled={busy || !doc?.analysis.eligible}>{busy?'Saving…':submitLabel}</button>
        <button type="button" className="secondary" disabled={busy} onClick={async()=>{try{await progress.flush();onCancel();}catch(e){setError(e.message);}}}>{draftMode?'Back to policies':'Cancel'}</button></div>
    </form></section>;
}

export function Documents() {
  const [docs,setDocs]=useState(null),[error,setError]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0),[notice,setNotice]=useState('');
  useEffect(()=>{
    let active=true;
    api('/documents').then(x=>{if(active)setDocs(x);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[reload]);
  async function remove(id) {
    setBusy(true);setError('');
    try {await api('/documents/'+id,{method:'DELETE'});setDocs(ds=>ds.filter(d=>d.id!==id));setNotice('Unused upload deleted.');}
    catch(e){setError(e.message);setReload(v=>v+1);}
    finally{setBusy(false);setConfirm('');}
  }
  return <section className="card"><h2>My documents</h2><p className="muted">Preview your certificates and remove uploads you haven’t attached to a request.</p>
    {error && <p role="alert" className="error">{error}</p>}{notice && <p role="status" className="notice">{notice}</p>}
    {docs===null && !error && <p>Loading documents…</p>}
    {docs?.length===0 && <p className="empty">Your first certificate will appear here after you upload it.</p>}
    {docs?.map(d=><div key={d.id} className="document-item"><div className="doc-row"><div><strong>{d.filename}</strong>
        <small>{timeLabel(d.createdAt)} · {d.inUse?'Attached to a record':d.removalPending?'Removal pending':'Unused upload'}</small></div>
        <div className="actions"><FileLink id={d.id}>Download</FileLink>{!d.inUse && <button className="link danger" disabled={busy} onClick={()=>{setConfirm(d.id);setNotice('');}}>Delete unused upload</button>}</div></div>
      {confirm===d.id && <div className="actions confirm-delete"><span>Permanently remove this file?</span>
        <button className="secondary danger" disabled={busy} onClick={()=>remove(d.id)}>Confirm delete</button>
        <button className="link" disabled={busy} onClick={()=>setConfirm('')}>Keep file</button></div>}
      {!d.removalPending && <SavedPreview id={d.id}/>}</div>)}
  </section>;
}
