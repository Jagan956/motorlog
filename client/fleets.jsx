import {useEffect,useState} from 'react';
import {api,post,currentDate,dateLabel} from './api.js';
import {fleetAttention} from './term-math.mjs';
import {coverLabel} from './term-math.mjs';

export default function Fleets({user,policies,refresh,onOpen}) {
  const [data,setData]=useState(null),[chosen,setChosen]=useState(''),[name,setName]=useState(''),[email,setEmail]=useState('');
  const [vehicle,setVehicle]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  useEffect(()=>{let active=true;api('/fleets').then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[reload,policies]);
  const fleet=data?.fleets.find(f=>f.id===chosen) || data?.fleets[0];
  const root='/fleets/'+fleet?.id;
  const vehicles=policies.filter(p=>p.fleet_id===fleet?.id), available=policies.filter(p=>p.owner_id===user.id && !p.fleet_id);
  const due=fleetAttention(vehicles,currentDate());
  async function action(path,body,message) {
    setBusy(true);setError('');setNotice('');
    try {const result=await post(path,body);if(path==='/fleets'){setChosen(result.id);setName('');}
      setEmail('');setVehicle('');setReload(n=>n+1);refresh();setNotice(message);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <section className="card workspace-tools"><h2>Fleet workspace</h2>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p className="notice" role="status">{notice}</p>}
    {data?.invitations.map(i=><div className="actions" key={i.id}><span>Invitation to {i.name}</span>
      <button className="secondary" disabled={busy} onClick={()=>action('/fleets/'+i.id+'/join',{},'Fleet joined.')}>Accept invitation</button></div>)}
    {(!data || !fleet) && <p className="muted">{data?'Create a company workspace or accept an invitation sent to your sign-in email.':'Loading fleets…'}</p>}
    {fleet && <><label>Company<select value={fleet.id} onChange={e=>{setChosen(e.target.value);setVehicle('');setError('');setNotice('');}}>{data.fleets.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <h3>Renewals needing attention</h3>
      {due.length? <ul>{due.map(({policy,period,term,days})=><li key={term.id+period.kind}><button className="link" onClick={()=>onOpen(policy.id)}>{policy.plate}</button> · {coverLabel(period.kind) || 'Policy'} {days<0?'expired':'ends'} {dateLabel(period.ends)} ({days<0?Math.abs(days)+' days ago':days+' days left'})</li>)}</ul>:<p className="muted">No recorded covers are overdue or due in the next 30 days.</p>}
      <h3>Fleet vehicles</h3>{!vehicles.length && <p className="muted">No vehicles have been added to this fleet.</p>}
      {vehicles.length>0 && <div className="table-wrap"><table><thead><tr><th>Vehicle</th><th>Open request</th><th>Reviewer</th><th>Last decision</th></tr></thead><tbody>
        {vehicles.map(p=>{
          const pending=p.requests.find(r=>r.status==='pending'),last=p.requests.find(r=>r.status!=='pending');
          return <tr key={p.id}><th><button className="link" onClick={()=>onOpen(p.id)}>{p.plate}</button></th><td>{pending?pending.kind:'None'}</td>
            <td>{pending && fleet.role==='manager'?<select aria-label={'Reviewer for '+p.plate} disabled={busy} value={pending.assignee_id || ''} onChange={e=>action(root+'/assign',{requestId:pending.id,userId:e.target.value},'Reviewer assigned.')}>
              <option value="">Choose reviewer</option>{fleet.members.filter(m=>m.user_id!==p.owner_id).map(m=><option key={m.user_id} value={m.user_id}>{m.name}</option>)}</select>:pending?.assignee || '—'}</td>
            <td>{last?last.status+' · '+last.reviewer:'Awaiting first decision'}</td></tr>;
        })}</tbody></table></div>}
      {fleet.role==='manager' && <><h3>Manage this fleet</h3>
        <form className="inline-form" onSubmit={e=>{e.preventDefault();action(root+'/invites',{email},'Invitation ready. Your colleague can accept it under Fleets after email sign-in.');}}>
          <label>Invite reviewer by email<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><button disabled={busy} className="secondary">Create invitation</button></form>
        <form className="inline-form" onSubmit={e=>{e.preventDefault();action(root+'/vehicles',{policyId:vehicle},'Vehicle added to the company workspace.');}}>
          <label>Add one of your vehicles<select value={vehicle} required onChange={e=>setVehicle(e.target.value)}><option value="">Choose a vehicle</option>{available.map(p=><option key={p.id} value={p.id}>{p.plate}</option>)}</select></label>
          <button className="secondary" disabled={busy || !vehicle}>Share with fleet</button></form></>}
    </>}
    <details open={data && !fleet?true:undefined}><summary>Create a fleet</summary><form className="inline-form" onSubmit={e=>{e.preventDefault();action('/fleets',{name},'Fleet created.');}}>
      <label>Company name<input required minLength="2" maxLength="100" value={name} onChange={e=>setName(e.target.value)}/></label><button className="primary" disabled={busy}>Create fleet</button></form></details>
  </section>;
}
