import { clean, requireValue, Problem } from './validation.mjs';
export async function lookupRecalls(input) {
  const make = clean(input.make,'make',1,50);
  const model = clean(input.model,'model',1,70);
  const modelYear = String(input.year ?? '');
  requireValue(/^\d{4}$/.test(modelYear) && +modelYear >= 1900 && +modelYear <= new Date().getUTCFullYear()+1,
    400,'Enter a valid model year.');
  const url = new URL('https://api.nhtsa.gov/recalls/recallsByVehicle');
  url.search = new URLSearchParams({make,model,modelYear});
  try {
    const result = await fetch(url,{signal:AbortSignal.timeout(10_000),headers:{Accept:'application/json'},redirect:'error'});
    if (!result.ok) throw new Error('upstream');
    const data = await result.json();
    if (!Array.isArray(data.results) || !Number.isInteger(data.Count) || data.Count !== data.results.length ||
        (data.Count === 0 && /\b(error|invalid|unavailable|failed|required)\b/i.test(String(data.Message || '')))) {
      throw new Error('response');
    }
    return { checkedAt:new Date().toISOString(), make,model,year:modelYear, source:url.href,
      recalls:data.results.map(x => ({campaign:x.NHTSACampaignNumber,component:x.Component,
        summary:x.Summary, remedy:x.Remedy, date:x.ReportReceivedDate})) };
  } catch { throw new Problem(502,'NHTSA could not be reached or returned an unexpected response. Try the live search again later.'); }
}
