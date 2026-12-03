import {visiblePolicy,scopeArgs} from './fleets.mjs';
import {validCoverKind,coverLabel} from '../client/term-math.mjs';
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
export async function reminder(db,user,id,kind) {
  const term = await db.get(`SELECT t.id,t.request_id,t.ends,p.plate,r.decided_at FROM terms t
    JOIN policies p ON p.id=t.policy_id JOIN requests r ON r.id=t.request_id
    WHERE t.id=? AND `+visiblePolicy,uuid(id),...scopeArgs(user));
  requireValue(term,404,'Recorded term unavailable.');
  let label='Motor insurance';
  if(kind!==undefined) {
    requireValue(validCoverKind(kind),400,'Choose a valid cover.');
    const period=await db.get('SELECT ends FROM cover_periods WHERE request_id=? AND kind=?',term.request_id,kind);
    requireValue(period,404,'Cover unavailable.');
    term.ends=period.ends; label=coverLabel(kind);
  }
  const tomorrow = new Date(term.ends+'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const compact = s=>s.replaceAll('-','');
  const stamp = new Date(term.decided_at).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
  const safe = s=>s.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/[,;]/g,c=>'\\'+c);
  const subject = safe(label+' expires - '+term.plate);
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MotorLog//Policy Desk//EN','CALSCALE:GREGORIAN',
    'BEGIN:VEVENT','UID:'+term.id+(kind?'-'+kind:'')+'@motorlog','DTSTAMP:'+stamp,'DTSTART;VALUE=DATE:'+compact(term.ends),
    'DTEND;VALUE=DATE:'+compact(tomorrow.toISOString().slice(0,10)),'SUMMARY:'+subject,'TRANSP:TRANSPARENT',
    'DESCRIPTION:'+safe(label+' for '+term.plate+' expires on '+term.ends+'. Review the renewal in MotorLog.'),
    'BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:-P7D','DESCRIPTION:'+safe(label+' expires in seven days for '+term.plate),
    'END:VALARM','END:VEVENT','END:VCALENDAR',''].map(fold).join('\r\n');
}
