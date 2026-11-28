import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { settings } from '../server/config.mjs';
import { addStaff, openRemoteDatabase } from '../server/database.mjs';
import { mailTransport, relayPayload } from '../server/mail.mjs';

function hostedEnv() {
  return {RENDER:'true',RENDER_EXTERNAL_URL:'https://motorlog.test.invalid',PORT:'10000',
    JWT_SECRET:randomBytes(32).toString('base64'),MONGO_URI:'mongodb://test.invalid/motorlog',
    TURSO_DATABASE_URL:'libsql://motorlog.test.invalid',TURSO_AUTH_TOKEN:randomUUID(),
    MAIL_RELAY_URL:'https://script.google.com/macros/s/TEST/exec',MAIL_RELAY_SECRET:randomBytes(32).toString('hex'),
    STAFF_EMAIL:'operator@test.invalid'};
}
test('Free hosting selects the real public origin, durable SQL and HTTPS mail',()=>{
  const env=hostedEnv(), cfg=settings(env);
  assert.equal(cfg.origin,env.RENDER_EXTERNAL_URL);
  assert.equal(cfg.remoteSql.token,env.TURSO_AUTH_TOKEN);assert.equal(cfg.relay.url,env.MAIL_RELAY_URL);
  assert.equal(cfg.smtp,undefined);assert.equal(cfg.port,10000);
  assert.throws(()=>settings({...env,RENDER_EXTERNAL_URL:'http://localhost:8080'}));
  for(const key of ['TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','MONGO_URI','MAIL_RELAY_SECRET','STAFF_EMAIL']) {
    assert.throws(()=>settings({...env,[key]:''}));
  }
});
// Exercise the libSQL driver contract against a durable SQLite file during offline tests.
function fileDriver(path) {
  const c=new DatabaseSync(path);c.exec('PRAGMA foreign_keys=ON');
  const execute=async({sql,args})=>{
    const s=c.prepare(sql);
    if(s.columns().length) return {rows:s.all(...args),rowsAffected:0};
    return {rows:[],rowsAffected:s.run(...args).changes};
  };
  return {execute,close:()=>c.close(),
    async batch(statements) {
      c.exec('BEGIN');try{for(const sql of statements)c.exec(sql);c.exec('COMMIT');}catch(e){c.exec('ROLLBACK');throw e;}
    },
    async transaction(mode) {
      c.exec(mode==='read'?'BEGIN':'BEGIN IMMEDIATE');
      return {execute,closed:false,
        async commit(){c.exec('COMMIT');this.closed=true;},
        async rollback(){c.exec('ROLLBACK');this.closed=true;},
        close(){if(!this.closed){c.exec('ROLLBACK');this.closed=true;}}
      };
    }
  };
}
test('The hosted SQL adapter preserves state on reopen and rolls back partial writes',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'motorlog-db-')), path=join(folder,'db.sqlite');
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  let db=await openRemoteDatabase(fileDriver(path)); const email='staff@test.invalid';
  await addStaff(db,'Reviewer',email);
  await assert.rejects(db.transaction(async tx=>{
    await tx.run('DELETE FROM accounts WHERE email=?',email);throw new Error('cancel');
  }),/cancel/);
  await db.close();db=await openRemoteDatabase(fileDriver(path));
  try {
    assert.equal((await db.get('SELECT role FROM accounts WHERE email=?',email)).role,'staff');
    assert.equal(await addStaff(db,'Reviewer',email),'Staff access already exists.');
  } finally {await db.close();}
});
function relaySandbox(secret) {
  const mail=[],cache=new Set();
  const context=vm.createContext({
    MailApp:{getRemainingDailyQuota:()=>100,sendEmail:(to,subject,body)=>mail.push({to,subject,body})},
    Utilities:{computeHmacSha256Signature:(m,k)=>createHmac('sha256',k).update(m).digest(),
      base64EncodeWebSafe:value=>Buffer.from(value).toString('base64url')},
    PropertiesService:{getScriptProperties:()=>({getProperty:()=>secret})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
    CacheService:{getScriptCache:()=>({get:k=>cache.has(k),put:k=>cache.add(k)})},
    ContentService:{MimeType:{JSON:'application/json'},createTextOutput:value=>({setMimeType:()=>value})}
  });
  vm.runInContext(readFileSync(new URL('../deploy/google-mail/Code.gs',import.meta.url),'utf8'),context);
  return {mail,post:body=>JSON.parse(context.doPost({postData:{contents:JSON.stringify(body)}}))};
}
test('The Node sender and Apps Script agree on signed OTPs and suppress repeated delivery',async()=>{
  const secret=randomBytes(32).toString('hex'), relay=relaySandbox(secret);
  const c={id:randomUUID(),email:'person@test.invalid',code:'038427'};
  const packet=relayPayload(secret,'otp',c);
  assert.equal(relay.post({...packet,email:'other@test.invalid'}).ok,false);
  assert.equal(relay.post(packet).ok,true);assert.equal(relay.post(packet).ok,true);
  assert.equal(relay.mail.length,1);assert.equal(relay.mail[0].to,c.email);assert.match(relay.mail[0].body,/038427/);
  assert.equal(relay.post(relayPayload(secret,'check')).ok,true);
  assert.equal(relay.post(relayPayload(secret,'otp',{...c,id:randomUUID(),email:'a@test.invalid,b@test.invalid'})).ok,false);
  assert.equal(relay.mail.length,1);
});
test('The HTTP sender handles the Google result redirect and refuses unrelated destinations',async t=>{
  const config=settings(hostedEnv()), sandbox=relaySandbox(config.relay.secret);
  let payload, allowed=true, resultReads=0;
  t.mock.method(globalThis,'fetch',async(url,opts={})=>{
    if(String(url)===config.relay.url){
      payload=JSON.parse(opts.body);
      return new Response(null,{status:302,headers:{Location:allowed?'https://script.googleusercontent.com/macros/echo?receipt=1':'https://other.test.invalid/result'}});
    }
    resultReads++;
    assert.equal(opts.body,undefined);
    return Response.json(sandbox.post(payload));
  });
  const transport=await mailTransport(config);
  await transport.verify();await transport.send({id:randomUUID(),email:'p@test.invalid',code:'000736'});
  assert.equal(sandbox.mail.length,1);assert.equal(resultReads,2);
  allowed=false;await assert.rejects(transport.verify(),/misconfigured/);assert.equal(resultReads,2);
});
