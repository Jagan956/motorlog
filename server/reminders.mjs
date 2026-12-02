import { requireValue, uuid } from './validation.mjs';

function fold(line) {
  const parts = [];
  let current = '';
  for (const character of line) {
    if (Buffer.byteLength(current + character) > 75) { parts.push(current); current = ' '; }
    current += character;
  }
  return [...parts,current].join('\r\n');
}
export async function reminder(db,user,id) {
  const term = await db.get(`SELECT t.id,t.ends,p.plate,r.decided_at FROM terms t
    JOIN policies p ON p.id=t.policy_id JOIN requests r ON r.id=t.request_id
    WHERE t.id=? AND (?='staff' OR p.owner_id=?)`,uuid(id),user.role,user.id);
  requireValue(term,404,'Recorded term unavailable.');
  const tomorrow = new Date(term.ends+'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const compact = s=>s.replaceAll('-','');
  const stamp = new Date(term.decided_at).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
  const safe = s=>s.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/[,;]/g,c=>'\\'+c);
  const subject = safe('Motor insurance expires - '+term.plate);
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MotorLog//Policy Desk//EN','CALSCALE:GREGORIAN',
    'BEGIN:VEVENT','UID:'+term.id+'@motorlog','DTSTAMP:'+stamp,'DTSTART;VALUE=DATE:'+compact(term.ends),
    'DTEND;VALUE=DATE:'+compact(tomorrow.toISOString().slice(0,10)),'SUMMARY:'+subject,'TRANSP:TRANSPARENT',
    'DESCRIPTION:'+safe('Insurance for '+term.plate+' expires on '+term.ends+'. Review the renewal in MotorLog.'),
    'BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:-P7D','DESCRIPTION:'+safe('Motor insurance expires in seven days for '+term.plate),
    'END:VALARM','END:VEVENT','END:VCALENDAR',''].map(fold).join('\r\n');
}
