import {createFleet,listFleets,invite,acceptInvite,linkVehicle,assign} from './fleets.mjs';
import {evaluationRoutes} from './evaluation.mjs';
import express from 'express';
import jwt from 'jsonwebtoken';
import { resolve } from 'node:path';
import { settings } from './config.mjs';
import { connectDatabase, addStaff } from './database.mjs';
import { Problem, requireValue } from './validation.mjs';
import { startChallenge, verifyChallenge, limit, sessionUser, sweepAuth, SESSION_LIFE } from './otp-store.mjs';
import { documentStore, documentRoutes, requireNewCertificate } from './documents.mjs';
import { mailTransport } from './mail.mjs';
import { enrol, requestRenewal, requestForReview, decide, dashboard, correction } from './policies.mjs';
import { liveUpdates } from './live.mjs';
import { lookupRecalls } from './recalls.mjs';
import { accuracy, reviewCounts } from './learning.mjs';
import { reminder } from './reminders.mjs';
import { isIP } from 'node:net';

const cfg = settings();
const db = await connectDatabase(cfg);
const docs = await documentStore(cfg.mongoUri);
const transport = await mailTransport(cfg);
if (cfg.staffEmail) await addStaff(db,'Policy reviewer',cfg.staffEmail);
const live = liveUpdates(db);
const app = express();
app.disable('x-powered-by');
app.set('etag',false);
const cookieName = 'motorlog_session';
const cookie = { httpOnly:true, sameSite:'strict', secure:cfg.origin.startsWith('https:'), path:'/' };
app.use((req,res,next) => {
  res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
  if (req.path.startsWith('/api/')) res.set('Cache-Control','no-store');
  if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.get('Origin') !== cfg.origin) {
    return next(new Problem(403,'Open MotorLog at ' + cfg.origin + ' and retry.'));
  }
  next();
});
app.use(express.json({limit:'32kb',strict:true}));
async function readSession(req) {
  const match = /(?:^|;\s*)motorlog_session=([^;]+)/.exec(req.get('Cookie') || '');
  if (!match) return null;
  let claims;
  try { claims = jwt.verify(match[1],cfg.secret,{algorithms:['HS256'],issuer:'motorlog',audience:'motorlog-web'}); }
  catch { return null; }
  if (typeof claims.sub !== 'string' || typeof claims.jti !== 'string') return null;
  const user = await sessionUser(db,claims.jti,claims.sub);
  return user ? {user,sid:claims.jti} : null;
}
async function auth(req,res,next) {
  const session = await readSession(req);
  if (!session) return next(new Problem(401,'Your session has ended. Sign in again.'));
  Object.assign(req,session);
  next();
}
function rate(key,ceil,period,who) {
  return async (req,res,next) => { await limit(db,cfg.secret,key + '/' + who(req),ceil,period); next(); };
}
function ip(req) {
  // Render's public edge supplies this header. Ignore forwarded headers on the direct local listener.
  const edgeAddress = cfg.hosted && req.get('CF-Connecting-IP');
  return (edgeAddress && isIP(edgeAddress)) ? edgeAddress : (req.socket.remoteAddress || 'local');
}
const actor = req => req.user.id;
app.get('/api/health',async (req,res) => {
  try { await Promise.all([db.get('SELECT 1'),docs.ping()]); }
  catch { throw new Problem(503,'The data stores are not ready.'); }
  res.json({status:'ready'});
});
app.get('/api/me',async (req,res) => res.json({user:(await readSession(req))?.user || null}));
app.post('/api/auth/code',rate('otp-ip',40,3600_000,ip),async (req,res) => {
  const challenge = await startChallenge(db,cfg.secret,req.body);
  if (challenge.code) {
    try { await transport.send(challenge); }
    catch {
      await db.run('DELETE FROM challenges WHERE id=?',challenge.id);
      throw new Problem(503,'Email delivery failed. Check the sender settings and retry in one minute.');
    }
  }
  res.json({challengeId:challenge.id});
});
app.post('/api/auth/verify',rate('verify-ip',100,3600_000,ip),async (req,res) => {
  const {user,session} = await verifyChallenge(db,cfg.secret,req.body?.challengeId,req.body?.code);
  const token = jwt.sign({sub:user.id, jti:session.id},cfg.secret,
    {algorithm:'HS256',issuer:'motorlog',audience:'motorlog-web',expiresIn:SESSION_LIFE/1000});
  res.cookie(cookieName,token,{...cookie,maxAge:SESSION_LIFE}).json({user});
});
app.post('/api/auth/logout',async (req,res) => {
  const session = await readSession(req);
  if (session) {
    await db.run('DELETE FROM sessions WHERE id=?',session.sid);
    live.signOut(session.sid);
  }
  res.clearCookie(cookieName,cookie).sendStatus(204);
});
app.get('/api/dashboard',auth,async (req,res) => res.json({policies:await dashboard(db,req.user)}));
app.get('/api/events',auth,live.subscribe);
const reader = documentRoutes(app,auth,db,docs.files,express,rate('upload',24,3600_000,actor),cfg.hosted ? 1 : 2,docs.pages);
evaluationRoutes(app,auth,db,docs.files,express,reader,rate('evaluation',120,3600_000,actor));
app.get('/api/fleets',auth,async(req,res)=>res.json(await listFleets(db,req.user)));
app.post('/api/fleets',auth,async(req,res)=>res.status(201).json(await createFleet(db,req.user,req.body.name)));
async function notifyFleet(id) {
  const members=await db.all('SELECT user_id FROM fleet_members WHERE fleet_id=?',id);
  live.publishTo(members.map(m=>m.user_id));
}
app.post('/api/fleets/:id/invites',auth,async(req,res)=>{await invite(db,req.user,req.params.id,req.body.email);res.sendStatus(204);});
app.post('/api/fleets/:id/join',auth,async(req,res)=>{await acceptInvite(db,req.user,req.params.id);await notifyFleet(req.params.id);res.sendStatus(204);});
app.post('/api/fleets/:id/vehicles',auth,async(req,res)=>{await linkVehicle(db,req.user,req.params.id,req.body.policyId);live.publish(req.user.id);await notifyFleet(req.params.id);res.sendStatus(204);});
app.post('/api/fleets/:id/assign',auth,async(req,res)=>{await assign(db,req.user,req.params.id,req.body.requestId,req.body.userId);await notifyFleet(req.params.id);res.sendStatus(204);});
async function finish(res,change,code) {
  const fleet=await db.get('SELECT fleet_id FROM fleet_vehicles WHERE policy_id=?',change.policyId);
  if(fleet) await notifyFleet(fleet.fleet_id); else live.publish(change.ownerId);
  res.status(code).json({policyId:change.policyId,requestId:change.requestId});
}
app.post('/api/policies',auth,async (req,res) => {
  requireValue(req.user.role === 'customer',403,'Customer access required.');
  const certificate=await reader.eligible(req.user,req.body?.docId);
  await finish(res,await enrol(db,req.user,req.body,certificate),201);
});
app.post('/api/policies/:id/renewals',auth,async (req,res) => {
  await finish(res,await requestRenewal(db,req.user,req.params.id),201);
});
app.post('/api/requests/:id/decision',auth,async (req,res) => {
  const r = await requestForReview(db,req.user,req.params.id);
  let certificate;
  if (req.body?.status === 'approved') {
    const id = req.body.docId || r.doc_id;
    if (r.kind === 'enrolment') requireValue(id === r.doc_id,409,'Review the certificate attached to this request.');
    certificate = await reader.eligible(req.user,id,id === r.doc_id);
    if (r.kind === 'renewal') await requireNewCertificate(docs.files,db,certificate,r.policy_id);
  }
  await finish(res,await decide(db,req.user,r.id,req.body,certificate),200);
});
app.post('/api/requests/:id/corrections',auth,async (req,res) => {
  const fields = req.body?.fields;
  let certificate;
  if (fields) {
    certificate=await reader.eligible(req.user,fields.docId);
  }
  await finish(res,await correction(db,req.user,req.params.id,req.body,certificate),201);
});
app.get('/api/review/accuracy',auth,async (req,res) => {
  requireValue(req.user.role === 'staff',403,'Staff access required.');
  const rows = await reviewCounts(db);
  res.json({fields:accuracy(rows),ocr:accuracy(rows,'ocr'),pdf:accuracy(rows,'pdf')});
});
app.get('/api/terms/:id/reminder.ics',auth,async (req,res) => {
  const ics = await reminder(db,req.user,req.params.id,req.query.cover);
  res.attachment('motorlog-'+req.params.id+'-expiry.ics').type('text/calendar; charset=utf-8').send(ics);
});
app.get('/api/recalls',auth,rate('recalls',30,600_000,actor),async (req,res) => {
  res.json(await lookupRecalls(req.query));
});
app.use('/api',(req,res,next) => next(new Problem(404,'API route unavailable.')));
app.get('/evaluation/:id',(req,res)=>res.sendFile(resolve('dist/index.html')));
app.use(express.static(resolve('dist'),{maxAge:0}));
app.use((err,req,res,next) => {
  if (res.headersSent) return next(err);
  const known = err instanceof Problem;
  const status = known ? err.status : (err.status === 413 ? 413 : err.status === 415 ? 415 : err.type === 'entity.parse.failed' ? 400 : 500);
  const message = known ? err.message : status === 413 ? 'The upload or request is too large.' :
    status === 415 ? 'Upload an uncompressed PDF, PNG or JPEG request.' :
    status === 400 ? 'The request contains invalid JSON.' : 'The operation failed. Please retry or check the server.';
  if (status >= 500) console.error('Request failed:',req.method,req.route?.path || 'service',err.name || 'Error');
  if (err.retryAfter) res.set('Retry-After',String(err.retryAfter));
  res.status(status).json({error:message});
});
await sweepAuth(db);
const sweep = setInterval(() => sweepAuth(db).catch(() => console.error('Session cleanup will retry.')), 600_000);
sweep.unref();
const server = app.listen(cfg.port,'0.0.0.0',() => console.log('MotorLog is ready at ' + cfg.origin));
async function shutdown() {
  clearInterval(sweep); live.close();
  server.close(async () => { transport.close(); await docs.client.close(); await db.close(); process.exit(0); });
}
process.once('SIGTERM',shutdown);
process.once('SIGINT',shutdown);
