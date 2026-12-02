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
export function expiryWatchlist(policies,today) {
  const result = [];
  for (const policy of policies) {
    const ordered = [...policy.terms].sort((a,b)=>a.starts.localeCompare(b.starts));
    ordered.forEach((term,i)=>{
      const left = day(term.ends)-day(today);
      const next = ordered[i+1];
      if (left >= 0 && left <= 30 && (!next || day(next.starts)>day(term.ends)+1)) {
        result.push({policy,term,days:left});
      }
    });
  }
  return result.sort((a,b)=>a.days-b.days || a.policy.plate.localeCompare(b.policy.plate));
}
