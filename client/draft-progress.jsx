import {useCallback,useEffect,useRef,useState} from 'react';
import {api,timeLabel} from './api.js';

export function useDraftProgress(initial) {
  const draft=useRef(initial || null),latest=useRef(null),queue=useRef(Promise.resolve()),timer=useRef(null);
  const [state,setState]=useState(initial?'Saved':'');
  const flush=useCallback(()=>{
    clearTimeout(timer.current);
    const work=async()=>{
      const item=latest.current;
      if(!item || item.id!==draft.current?.id) return draft.current;
      setState('Saving…');
      try {
        const saved=await api('/drafts/'+item.id,{method:'PUT',json:{revision:draft.current.revision,fields:item.fields}});
        if(draft.current?.id===item.id) {
          draft.current=saved;
          if(latest.current===item){latest.current=null;setState('Saved');}
        }
        return saved;
      } catch(e){setState(e.message);throw e;}
    };
    const pending=queue.current.then(work);queue.current=pending.catch(()=>{});return pending;
  },[]);
  function start(value){clearTimeout(timer.current);latest.current=null;draft.current=value;setState(value?'Saved':'');}
  function edited(fields){
    if(!draft.current)return;
    latest.current={id:draft.current.id,fields};setState('Saving…');clearTimeout(timer.current);
    timer.current=setTimeout(()=>flush().catch(()=>{}),350);
  }
  useEffect(()=>{
    const reconnect=()=>flush().catch(()=>{});
    window.addEventListener('online',reconnect);
    return ()=>{window.removeEventListener('online',reconnect);clearTimeout(timer.current);if(latest.current)flush().catch(()=>{});};
  },[flush]);
  return {draft,start,edited,flush,state};
}
export function DraftList({drafts,onResume,onRecord}) {
  if(!drafts?.length) return null;
  return <section className="card"><h2>Submission progress</h2><div className="vehicle-list">
    {drafts.map(d=><button key={d.id} className="vehicle-row" onClick={()=>d.request_id?onRecord(d.policy_id):onResume(d)}>
      <span><strong>{d.fields.plate || 'Insurance certificate'}</strong><small>{timeLabel(d.updated_at)}</small></span>
      <span>{d.request_id?(d.status==='pending'?'Submitted · pending review':d.status):'Resume saved draft'}</span></button>)}</div></section>;
}
