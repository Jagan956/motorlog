import { execFileSync } from 'node:child_process';
import { settings } from '../server/config.mjs';
import { connectDatabase } from '../server/database.mjs';
import { documentStore } from '../server/documents.mjs';
import { mailTransport } from '../server/mail.mjs';
const cfg = settings();
async function check(label, fn) {
  try { await fn(); console.log('PASS  ' + label); }
  catch (error) { console.error('FAIL  ' + label + ' (' + (error.code || error.name || 'error') + ')'); process.exitCode=1; }
}
await check('Policy database',async () => { const db=await connectDatabase(cfg); try {await db.get('SELECT 1');} finally {await db.close();} });
await check('MongoDB document storage',async () => {
  const store=await documentStore(cfg.mongoUri); try {await store.ping();} finally {await store.client.close();}
});
await check('English neural OCR and PDF renderer',() => {
  const languages=execFileSync('tesseract',['--list-langs'],{encoding:'utf8'});
  if (!languages.split(/\s+/).includes('eng')) throw new Error('English model missing');
  execFileSync('pdftocairo',['-v'],{stdio:'pipe'});
  execFileSync('pdfinfo',['-v'],{stdio:'pipe'});
  execFileSync('pdftotext',['-v'],{stdio:'pipe'});
  execFileSync('python3',['-I','-c','from PIL import Image'],{stdio:'pipe'});
});
await check(cfg.relay?'Signed HTTPS email relay':'SMTP connection, TLS and login',async () => {
  const transport=await mailTransport(cfg); try {await transport.verify();} finally {transport.close();}
});
