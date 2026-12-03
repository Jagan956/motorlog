export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function requireValue(condition, status, message) {
  if (!condition) throw new Problem(status, message);
}
export function clean(value, label, min, max) {
  requireValue(typeof value === 'string', 400, 'Enter ' + label + '.');
  const result = value.trim();
  requireValue(result.length >= min && result.length <= max && !/[\u0000-\u001f\u007f]/.test(result),
    400, 'Check ' + label + ' (' + min + '–' + max + ' characters).');
  return result;
}
export function emailAddress(value) {
  const email = clean(value, 'email address', 3, 254).toLowerCase();
  requireValue(/^[^@\s<>,;:"]+@[^@\s<>,;:"]+\.[^@\s<>,;:"]+$/.test(email), 400, 'Enter a valid email address.');
  return email;
}
export function uuid(value) {
  requireValue(typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value),
    400, 'Invalid record ID.');
  return value;
}
export function plate(value) {
  const input = clean(value, 'vehicle registration', 4, 22).toUpperCase().replace(/[\s-]/g, '');
  requireValue(/^[A-Z0-9]{4,15}$/.test(input) && /[A-Z]/.test(input) && /\d/.test(input),
    400, 'Copy the letters and numbers from the vehicle registration.');
  return input;
}
export function dateOnly(value, label) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), 400, 'Enter ' + label + '.');
  const time = new Date(value + 'T00:00:00Z');
  requireValue(Number.isFinite(time.getTime()) && time.toISOString().slice(0,10) === value,
    400, 'Check ' + label + '.');
  return value;
}
export function termFields(input) {
  const starts = dateOnly(input?.starts, 'coverage start date');
  const ends = dateOnly(input?.ends, 'coverage end date');
  requireValue(ends >= starts, 400, 'The end date must be on or after the start date.');
  const amount = String(input?.premium ?? '').trim();
  requireValue(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(amount), 400, 'Enter the premium in rupees with up to two decimal places.');
  const [rupees, fraction = ''] = amount.split('.');
  return {
    insurer: clean(input?.insurer, 'insurer name', 2, 120),
    number: clean(input?.number, 'policy number', 2, 80),
    starts, ends, paise: Number(rupees) * 100 + Number(fraction.padEnd(2, '0')),
    docId: uuid(input?.docId)
  };
}
