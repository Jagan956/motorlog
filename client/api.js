export async function api(path, options={}) {
  const { json, ...init } = options;
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers = {...init.headers,'Content-Type':'application/json'};
  }
  let response;
  try { response = await fetch('/api' + path,{...init, cache:'no-store',credentials:'same-origin'}); }
  catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Cannot connect to MotorLog. Check your connection and retry.');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.error || 'Request failed. Please try again.');
    error.status = response.status;
    if (response.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('session-ended'));
    throw error;
  }
  return response.status === 204 ? null : response.json();
}
export const post = (path,json) => api(path,{method:'POST',json});
export function timeLabel(value) { return new Date(value).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}); }
export function dateLabel(value) {
  return new Date(value+'T00:00:00Z').toLocaleDateString('en-IN',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});
}
export const money = paise => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(paise/100);
export function currentDate() {
  const p = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const value = type => p.find(x=>x.type===type).value;
  return [value('year'),value('month'),value('day')].join('-');
}
export function coverage(terms) {
  const today = currentDate();
  terms=terms.flatMap(t=>t.periods?.length?t.periods:[t]);
  if (terms.some(t => t.starts <= today && t.ends >= today)) return 'In term';
  if (terms.some(t => t.starts > today)) return 'Upcoming';
  return terms.length ? 'Expired' : 'Awaiting record';
}
