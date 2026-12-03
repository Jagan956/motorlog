import {dateLabel} from './api.js';

import {useState} from 'react';
import {coverNames,coverLabel,validCoverKind,customKind} from './term-math.mjs';
export function CoverEditor({periods,onChange,onLocate,onMark,disabled}) {
  const [custom,setCustom]=useState('');
  const kinds=[...new Set([...Object.keys(coverNames),...periods.map(p=>p.kind)])];
  function add(){
    const kind=customKind(custom);
    if(validCoverKind(kind) && !kinds.includes(kind) && periods.length<16){
      onChange([...periods,{kind,starts:'',ends:'',evidence:{}}]);setCustom('');
    }
  }
  function set(kind,change) {onChange(periods.map(p=>p.kind===kind?{...p,...change}:p));}
  return <fieldset className="cover-editor" disabled={disabled}><legend>Dates for each cover</legend>
    <p className="muted">Select the covers named on this certificate. Copy their own dates and mark the source on the page.</p>
    {kinds.map(kind=>{
      const name=coverLabel(kind);
      const row=periods.find(p=>p.kind===kind);
      return <div className="cover-row" key={kind}><label className="check"><input type="checkbox" checked={!!row} onChange={e=>onChange(e.target.checked?
        [...periods,{kind,starts:'',ends:'',evidence:{}}]:periods.filter(p=>p.kind!==kind))}/>{name}</label>
        {row && <div className="cover-fields">{['starts','ends'].map(key=><div key={key}>
          <label>{name} {key==='starts'?'start':'expiry'}<input type="date" required value={row[key]} min={key==='ends'?row.starts:undefined}
            onFocus={()=>row.evidence?.[key] && onLocate(row.evidence[key])} onChange={e=>set(kind,{[key]:e.target.value,evidence:{...row.evidence,[key]:null}})}/></label>
          {row.evidence?.[key] && <button type="button" className="link" onClick={()=>onLocate(row.evidence[key])}>See page {row.evidence[key].page}</button>}{' '}
          <button type="button" className="link" onClick={()=>onMark(kind,key)}>Mark date on page</button></div>)}</div>}</div>;
    })}<div className="inline-form"><label>Another cover named on the certificate<input value={custom} maxLength="55" onChange={e=>setCustom(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={!validCoverKind(customKind(custom)) || kinds.includes(customKind(custom)) || periods.length>=16} onClick={add}>Add named cover</button></div></fieldset>;
}
export function PeriodList({periods,onLocate,calendar}) {
  if(!periods?.length)return null;
  return <div className="table-wrap"><table><thead><tr><th>Cover</th><th>Start</th><th>Expiry</th>{calendar && <th>Reminder</th>}</tr></thead>
    <tbody>{periods.map(p=><tr key={p.kind}><th scope="row">{coverLabel(p.kind)}</th>{['starts','ends'].map(k=><td key={k}>
      {p.evidence?.[k]?<button className="link" onClick={()=>onLocate(p.evidence[k])}>{dateLabel(p[k])} · p. {p.evidence[k].page}</button>:dateLabel(p[k])}</td>)}
      {calendar && <td>{calendar(p.kind)}</td>}</tr>)}</tbody></table></div>;
}
