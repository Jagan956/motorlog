import { randomInt, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { clean, emailAddress, requireValue, uuid, Problem } from './validation.mjs';

export const OTP_LIFE = 10 * 60_000;
export const SESSION_LIFE = 8 * 60 * 60_000;
function mac(secret, value) { return createHmac('sha256', secret).update(value).digest('hex'); }
function digest(secret, id, code) { return mac(secret, 'code/' + id + '/' + code); }
export async function limit(db, secret, key, max, interval) {
  const now = Date.now();
  const token = mac(secret, 'limit/' + key);
  const result = await db.get(`INSERT INTO rate_windows VALUES(?,1,?)
    ON CONFLICT(token) DO UPDATE SET hits=CASE WHEN resets_at<=? THEN 1 ELSE hits+1 END,
    resets_at=CASE WHEN resets_at<=? THEN excluded.resets_at ELSE resets_at END
    RETURNING hits,resets_at`,token, now + interval, now, now);
  if (result.hits > max) {
    const wait = Math.max(1, Math.ceil((result.resets_at - now) / 1000));
    const error = new Problem(429, 'Please try again in ' + wait + ' seconds.');
    error.retryAfter = wait;
    throw error;
  }
}
export async function startChallenge(db, secret, input) {
  const email = emailAddress(input?.email);
  const mode = input?.mode;
  requireValue(['register','login'].includes(mode), 400, 'Select sign in or create account.');
  const name = mode === 'register' ? clean(input?.name, 'your name', 2, 80) : null;
  await limit(db, secret, 'cooldown/' + email, 1, 60_000);
  await limit(db, secret, 'mail-hour/' + email, 6, 3600_000);
  const exists = await db.get('SELECT id FROM accounts WHERE email=?',email);
  const id = randomUUID();
  if ((mode === 'login' && !exists) || (mode === 'register' && exists)) return { id };
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await db.run(`INSERT INTO challenges(id,email,name,mode,digest,expires_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET id=excluded.id, name=excluded.name, mode=excluded.mode,
    digest=excluded.digest, expires_at=excluded.expires_at, attempts=0`,id,email,name,mode,digest(secret,id,code),Date.now()+OTP_LIFE);
  return { id, email, code };
}
export async function verifyChallenge(db, secret, challengeId, code) {
  const id = uuid(challengeId);
  requireValue(typeof code === 'string' && /^\d{6}$/.test(code), 400, 'Enter the six-digit code.');
  // Returning null commits failed attempts; throwing inside the transaction would roll them back.
  const result = await db.transaction(async tx => {
    const record = await tx.get('SELECT * FROM challenges WHERE id=?',id);
    if (!record || record.expires_at <= Date.now() || record.attempts >= 5) return null;
    if (!timingSafeEqual(Buffer.from(record.digest,'hex'),Buffer.from(digest(secret,id,code),'hex'))) {
      await tx.run('UPDATE challenges SET attempts=attempts+1 WHERE id=?',id);
      return null;
    }
    await tx.run('DELETE FROM challenges WHERE id=?',id);
    if (record.mode === 'register') {
      const added = await tx.run('INSERT INTO accounts VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING',randomUUID(),record.email,record.name,'customer',Date.now());
      if (!added.changes) return null;
    }
    const user = await tx.get('SELECT id,name,email,role FROM accounts WHERE email=?',record.email);
    if (!user) return null;
    const session = { id: randomUUID(), expires: Date.now() + SESSION_LIFE };
    await tx.run('INSERT INTO sessions VALUES(?,?,?)',session.id,user.id,session.expires);
    return { user, session };
  });
  requireValue(result, 401, 'The code is incorrect or expired. Check your latest email, or request a new code.');
  return result;
}
export async function sessionUser(db, sid, uid) {
  return await db.get(`SELECT a.id,a.name,a.email,a.role FROM sessions s JOIN accounts a ON s.user_id=a.id
    WHERE s.id=? AND s.user_id=? AND s.expires_at>?`,sid, uid, Date.now());
}
export async function sweepAuth(db) {
  const now = Date.now();
  await db.run('DELETE FROM challenges WHERE expires_at<=?',now);
  await db.run('DELETE FROM sessions WHERE expires_at<=?',now);
  await db.run('DELETE FROM rate_windows WHERE resets_at<=?',now);
}
