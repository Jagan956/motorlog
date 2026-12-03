export const coverNames={own_damage:'Own damage',third_party:'Third-party liability',personal_accident:'Personal accident'};
export const customKind=name=>'custom-'+name.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
export const validCoverKind=kind=>typeof kind==='string' && (Object.hasOwn(coverNames,kind) ||
  (kind.length<=70 && /^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kind)));
export function coverLabel(kind) {
  if(Object.hasOwn(coverNames,kind))return coverNames[kind];
  const label=String(kind).replace(/^custom-/,'').replaceAll('-',' ');
  return label.charAt(0).toUpperCase()+label.slice(1);
}

const DAY = 86_400_000;
const day = iso => /^\d{4}-\d\d-\d\d$/.test(iso || '') ? Date.parse(iso+'T00:00:00Z') / DAY : NaN;

export function compareTerms(previous,next) {
  const gap = day(next.starts) - day(previous.ends) - 1;
  const hasPremium = Number.isSafeInteger(next.paise) && Number.isSafeInteger(previous.paise);
  const delta = hasPremium ? next.paise - previous.paise : null;
  const old = previous.covers || [], current = next.covers || [];
  const normalized = new Set(current.map(s=>s.trim().toLowerCase()));
  return {gap:Number.isFinite(gap) ? gap : null,delta,
    percent:hasPremium && previous.paise > 0 ? 100 * delta/previous.paise : null,
    absent:old.length && current.length ? old.filter(s=>!normalized.has(s.trim().toLowerCase())) : null};
}
export function comparePeriods(history,next) {
  return (next.periods || []).map(period=>{
    const previous=history.flatMap(t=>t.periods || []).filter(p=>p.kind===period.kind && p.starts<=period.ends)
      .sort((a,b)=>b.ends.localeCompare(a.ends))[0];
    return {kind:period.kind,previous,gap:previous?day(period.starts)-day(previous.ends)-1:null};
  });
}
export function expiryWatchlist(policies,today) {
  const rows=[];
  for(const policy of policies) {
    const groups=new Map();
    for(const term of policy.terms) {
      for(const period of term.periods?.length ? term.periods : [{kind:'',starts:term.starts,ends:term.ends}]) {
        if(!groups.has(period.kind)) groups.set(period.kind,[]);
        groups.get(period.kind).push({term,period});
      }
    }
    for(const periods of groups.values()) {
      periods.sort((a,b)=>a.period.starts.localeCompare(b.period.starts));
      periods.forEach(({term,period},index)=>{
        const days=day(period.ends)-day(today),next=periods[index+1]?.period;
        if(days>=0 && days<=30 && (!next || day(next.starts)>day(period.ends)+1))
          rows.push({policy,term,period,days});
      });
    }
  }
  return rows.sort((a,b)=>a.days-b.days || a.policy.plate.localeCompare(b.policy.plate));
}

// A fleet also needs the most recently expired period for covers without current protection.
export function fleetAttention(policies,today) {
  const due=expiryWatchlist(policies,today);
  for(const policy of policies) {
    const groups=new Map();
    for(const term of policy.terms) for(const period of term.periods?.length?term.periods:[{kind:'',starts:term.starts,ends:term.ends}]) {
      if(!groups.has(period.kind))groups.set(period.kind,[]);
      groups.get(period.kind).push({policy,term,period});
    }
    for(const periods of groups.values()) {
      if(periods.some(r=>r.period.starts<=today && r.period.ends>=today))continue;
      const past=periods.filter(r=>r.period.ends<today).sort((a,b)=>b.period.ends.localeCompare(a.period.ends))[0];
      if(past)due.push({...past,days:day(past.period.ends)-day(today)});
    }
  }
  return due.sort((a,b)=>a.days-b.days || a.policy.plate.localeCompare(b.policy.plate));
}

export function coverSummary(terms,today) {
  const groups=new Map();
  for(const term of terms) for(const p of term.periods || []) {
    if(!groups.has(p.kind))groups.set(p.kind,[]);
    groups.get(p.kind).push(p);
  }
  return [...groups].map(([kind,periods])=>{
    periods.sort((a,b)=>a.starts.localeCompare(b.starts));
    const active=periods.find(p=>p.starts<=today && p.ends>=today);
    const next=periods.find(p=>p.starts>today), current=active || next || periods.at(-1);
    const days=active || !next?day(current.ends)-day(today):day(next.starts)-day(today);
    const status=active?(days===0?'Expires today':'Expires in '+days+' days'):
      next?'Starts in '+days+' days':'Expired '+Math.abs(days)+' days ago';
    return {kind,period:current,status,active:Boolean(active),upcoming:Boolean(next)};
  });
}
