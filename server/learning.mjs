import { requireValue } from './validation.mjs';

export const reviewFields = ['plate','insurer','number','starts','ends','premium'];

export function comparable(field, value) {
  const text = String(value ?? '').trim().normalize('NFKC');
  if (field === 'premium') {
    const amount = text.replaceAll(',', '');
    return /^\d+(?:\.\d{1,2})?$/.test(amount) ? Number(amount).toFixed(2) : text;
  }
  if (field === 'plate') return text.replace(/[\s-]/g,'').toUpperCase();
  return text.replace(/\s+/g,' ').toLowerCase();
}

function features(analysis, field) {
  const anchor = analysis.anchors?.[field];
  const confidence = anchor?.confidence;
  const value = String(analysis.fields?.[field] ?? '');
  const source = anchor?.method ?? (analysis.methods?.length === 1 ? analysis.methods[0] : analysis.method);
  return {
    method: source === 'PDF text' ? 'pdf' : source === 'OCR' ? 'ocr' : 'mixed',
    confidence: !Number.isFinite(confidence) ? 'unknown' : confidence < 75 ? 'low' : confidence < 90 ? 'medium' : 'high',
    shape: /[^\p{L}\p{N}\s]/u.test(value) ? 'punctuated' : /\d/.test(value) && /\p{L}/u.test(value) ? 'mixed' :
      /\d/.test(value) ? 'numeric' : 'text'
  };
}

export async function recordReview(tx, id, analysis, confirmed) {
  requireValue(analysis?.eligible && analysis.version === 2,409,'Read the certificate again before confirming its fields.');
  for (const field of reviewFields) {
    const extracted = analysis.fields[field];
    const outcome = !extracted ? 'missing' : comparable(field, extracted) === comparable(field, confirmed[field]) ? 'correct' : 'corrected';
    const f = features(analysis, field);
    await tx.run('INSERT INTO ocr_reviews(request_id,field,outcome,method,confidence,shape) VALUES(?,?,?,?,?,?)',
      id,field,outcome,f.method,f.confidence,f.shape);
  }
}

export function reviewCounts(db,trainingOnly=false) {
  return db.all(`SELECT field,outcome,method,confidence,shape,count(*) n FROM ocr_reviews o
    ${trainingOnly ? "WHERE NOT EXISTS (SELECT 1 FROM review_fingerprints f JOIN evaluation_sets s ON s.fingerprint=f.fingerprint WHERE f.request_id=o.request_id AND s.partition='holdout')" : ''}
    GROUP BY field,outcome,method,confidence,shape`);
}

export function accuracy(rows, source = 'all') {
  return reviewFields.map(field => {
    const score = {field,correct:0,corrected:0,missing:0};
    for (const row of rows) if (row.field === field && (source === 'all' || source === row.method)) score[row.outcome] += Number(row.n);
    return score;
  });
}

// Categorical naive Bayes. The stored counts are sufficient statistics. They contain
// no policy values and only change inside a staff-confirmed approval transaction.
export function reviewHints(rows, analysis) {
  const hints = [];
  for (const field of reviewFields) {
    if (!analysis.fields?.[field]) continue;
    const examples = rows.filter(r => r.field === field && r.outcome !== 'missing');
    const groups = ['correct','corrected'].map(label => examples.filter(r => r.outcome === label));
    const sum = group => group.reduce((n,r) => n + Number(r.n),0);
    const totals = groups.map(sum);
    const n = totals[0] + totals[1];
    if (n < 5 || totals[1] < 2) continue;
    const observed = features(analysis, field);
    const buckets = {method:2,confidence:4,shape:4};
    const logs = groups.map((group, i) => {
      let log = Math.log((totals[i] + 1) / (n + 2));
      for (const key of Object.keys(buckets)) {
        const matches = sum(group.filter(r => r[key] === observed[key]));
        log += Math.log((matches + 1) / (totals[i] + buckets[key]));
      }
      return log;
    });
    const risk = 1 / (1 + Math.exp(logs[0] - logs[1]));
    if (risk >= 0.55) hints.push({field, reviewed:n, corrections:totals[1], score:Math.round(risk*100)});
  }
  return hints.sort((a,b) => b.score-a.score);
}
