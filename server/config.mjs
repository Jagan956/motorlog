import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { emailAddress } from './validation.mjs';

export function settings(env=process.env) {
  const hosted=env.RENDER==='true' || Boolean(env.RENDER_EXTERNAL_URL);
  const address=env.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL || (hosted?'':'http://localhost:8080');
  let url;
  try { url=new URL(address); } catch { throw new Error('Set a valid public origin for MotorLog.'); }
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname!=='/' ||
      (url.protocol!=='https:' && !(url.protocol==='http:' && local && !hosted))) {
    throw new Error('Use a public HTTPS origin or local development on localhost.');
  }
  const secret=env.JWT_SECRET || '';
  if (!/^(?:[a-f0-9]{2}){32,}$/i.test(secret) && !/^[A-Za-z0-9+/]{43}=$/.test(secret)) {
    throw new Error('Generate a 256-bit JWT_SECRET using the Blueprint or Setup.cmd.');
  }
  if (!env.MONGO_URI) throw new Error('Set MONGO_URI for certificate storage.');
  const port=Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port<1 || port>65535) throw new Error('Invalid PORT.');
  const config={origin:url.origin,secret,mongoUri:env.MONGO_URI,port,hosted,sqlPath:env.SQL_PATH || resolve('data','motorlog.sqlite')};
  if (hosted) {
    if (!/^libsql:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(env.TURSO_DATABASE_URL || '') || !env.TURSO_AUTH_TOKEN) {
      throw new Error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for persistent cloud records.');
    }
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(env.MAIL_RELAY_URL || '') ||
        !/^[a-f0-9]{64}$/i.test(env.MAIL_RELAY_SECRET || '')) {
      throw new Error('Set the Apps Script /exec URL and its 64-character MAIL_RELAY_SECRET.');
    }
    config.remoteSql={url:env.TURSO_DATABASE_URL,token:env.TURSO_AUTH_TOKEN};
    config.relay={url:env.MAIL_RELAY_URL,secret:env.MAIL_RELAY_SECRET};
    config.staffEmail=emailAddress(env.STAFF_EMAIL);
  } else {
    const smtp=JSON.parse(readFileSync(env.SMTP_CONFIG || 'secrets/smtp.json','utf8').replace(/^\uFEFF/,''));
    if (!smtp?.host || ![465,587].includes(smtp.port) || !smtp.user || !smtp.password || !smtp.from) {
      throw new Error('Run Setup.cmd to configure the local SMTP sender.');
    }
    config.smtp=smtp;
  }
  return config;
}
