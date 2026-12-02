import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, post, coverage } from './api.js';
import Auth from './auth.jsx';
import { TermForm, Documents } from './certificate.jsx';
import { PolicyList, PolicyDetail } from './policies.jsx';
import { Watchlist, Accuracy } from './insights.jsx';
import Recalls from './recalls.jsx';

function Workspace({user,onExit}) {
  const staff=user.role==='staff';
  const [view,setView]=useState('policies'),[selected,setSelected]=useState(''),[adding,setAdding]=useState(false);
  const [policies,setPolicies]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[live,setLive]=useState('Connecting');
  const revision=useRef(0);
  const refresh=useCallback(async()=>{
    const seq=++revision.current;
    try {
      const data=await api('/dashboard');
      if(seq===revision.current){setPolicies(data.policies);setError('');}
    }catch(err){if(seq===revision.current)setError(err.message);}
  },[]);
  useEffect(()=>{
    refresh();
    const events=new EventSource('/api/events');
    events.addEventListener('changed',()=>{setLive('Live');refresh();});
    events.addEventListener('expired',()=>window.dispatchEvent(new Event('session-ended')));
    events.onerror=()=>setLive('Reconnecting');
    const timer=setInterval(refresh,30_000);
    return ()=>{revision.current++;events.close();clearInterval(timer);};
  },[refresh]);
  function tab(next){setView(next);setAdding(false);setSelected('');setMessage('');}
  function changed(text){setMessage(text);refresh();}
  async function submit(fields){
    const change=await post('/policies',fields);
    setAdding(false);setSelected(change.policyId);changed('Your policy was sent to staff for review.');
  }
  async function logout(){
    try{await post('/auth/logout',{});onExit();}catch(err){setError(err.message);}
  }
  const active=policies?.find(p=>p.id===selected);
  return <div className="shell"><header className="topbar"><div className="top-inner">
    <div className="wordmark"><i className="mark" aria-hidden="true">M</i>MotorLog</div>
    <div className="account"><span>{user.name}</span><button className="quiet" onClick={logout}>Sign out</button></div></div></header>
    <div className="wrap"><section className="mast"><div><p className="kicker">{staff?'STAFF WORKSPACE':'CUSTOMER WORKSPACE'}</p><h1>{staff?'Review desk':'Policy desk'}</h1></div>
      <span className={'connection '+(live==='Live'?'online':'')} role="status">{live}</span></section>
      <nav className="nav" aria-label="Workspace">{[['policies','Policies'],['watch','Expiry watchlist'],['documents','My documents'],...(staff?[['accuracy','OCR accuracy']]:[]),['recalls','U.S. recalls']].map(([k,label])=>
        <button key={k} className={k===view?'active':''} aria-current={k===view?'page':undefined} onClick={()=>tab(k)}>{label}</button>)}</nav>
      {error && <p role="alert" className="error">{error} <button className="link" onClick={refresh}>Retry</button></p>}
      {message && <p className="notice" role="status">{message}</p>}
      {view==='documents'?<Documents/>:view==='recalls'?<Recalls/>:view==='accuracy' && staff?<Accuracy revision={policies}/>:adding?
        <TermForm title="Add an existing policy" submitLabel="Submit for review" onSubmit={submit} onCancel={()=>setAdding(false)}/>:
        policies===null?<div className="card" role="status">{error?'Waiting for a connection.':'Loading policy records…'}</div>:
        view==='watch'?<Watchlist policies={policies} staff={staff} onOpen={id=>{tab('policies');setSelected(id);}}/>:
        active?<PolicyDetail key={active.id} record={active} staff={staff} onBack={()=>tab('policies')} onEnrol={()=>setAdding(true)} onChange={changed}/>:
        <><div className="stats">{[['Vehicles',policies.length],['Pending review',policies.filter(p=>p.requests.some(r=>r.status==='pending')).length],
          ['In term today',policies.filter(p=>coverage(p.terms)==='In term').length]].map(([label,count])=><div key={label}><span>{label}</span><strong>{count}</strong></div>)}</div>
          <PolicyList policies={policies} staff={staff} select={id=>{setSelected(id);setMessage('');}} newPolicy={()=>{setAdding(true);setMessage('');}}/></>}
    </div></div>;
}
function App(){
  const [user,setUser]=useState(undefined),[error,setError]=useState('');
  const boot=useCallback(()=>{setError('');api('/me').then(data=>setUser(data.user)).catch(e=>setError(e.message));},[]);
  useEffect(()=>{boot();const expired=()=>setUser(null);window.addEventListener('session-ended',expired);
    return ()=>window.removeEventListener('session-ended',expired);},[boot]);
  if (user===undefined) return <div className="boot"><h1>MotorLog</h1>{error?<><p role="alert">{error}</p><button className="secondary" onClick={boot}>Retry connection</button></>:<p>Opening your policy desk…</p>}</div>;
  return user?<Workspace key={user.id} user={user} onExit={()=>setUser(null)}/>:<Auth onLogin={setUser}/>;
}
createRoot(document.getElementById('root')).render(<App/>);
