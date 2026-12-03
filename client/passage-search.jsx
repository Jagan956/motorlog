import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';

export default function PassageSearch({id,onLocate}) {
  const [question,setQuestion]=useState(''),[results,setResults]=useState([]),[progress,setProgress]=useState(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const active=useRef(null);
  useEffect(()=>()=>active.current?.abort(),[id]);
  function reset(value){
    active.current?.abort();active.current=null;setQuestion(value);setResults([]);setProgress(null);setError('');setBusy(false);
  }
  async function search(more=false) {
    active.current?.abort();
    const controller=new AbortController();active.current=controller;
    let page=more?progress.page+1:1, partial=more && progress.partial;
    setBusy(true);setError('');
    if(!more){setResults([]);setProgress(null);}
    try {
      while(true) {
        const data=await api('/documents/'+id+'/search',{method:'POST',json:{question,page},signal:controller.signal});
        if(controller.signal.aborted)return;
        partial=Boolean(partial || data.truncated);
        setProgress({page,total:data.total,partial});setResults(old=>[...old,...data.hits]);
        if(data.hits.length) {onLocate(data.hits[0]);break;}
        if(page>=data.total) break;
        page++;
      }
    } catch(e){if(!controller.signal.aborted)setError(e.message);}
    finally{if(active.current===controller)setBusy(false);}
  }
  return <div className="passage-search"><label>Search this policy<input type="search" value={question}
    placeholder="Where does my policy mention theft?" onChange={e=>reset(e.target.value)}
    onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(question.trim() && !busy)search();}}}/></label>
    <div className="actions"><button type="button" className="secondary" disabled={busy || !question.trim()} onClick={()=>search()}>Find wording</button>
      {progress && progress.page<progress.total && !busy && <button type="button" className="link" onClick={()=>search(true)}>Search remaining pages</button>}</div>
    {busy && <small role="status">Searching certificate pages…</small>}
    {error && <p className="error" role="alert">{error}</p>}
    {results.length>0 && <ul>{results.map((hit,i)=><li key={i}><button type="button" className="link" onClick={()=>onLocate(hit)}>Page {hit.page} · {hit.text}</button></li>)}</ul>}
    {progress && <small role="status">{!busy && progress.page===progress.total && !results.length ? 'No matching wording found in the text read. ' : ''}
      Read {progress.page} of {progress.total} pages.{progress.partial?' Some dense page text reached the reading limit.':''}</small>}</div>;
}
