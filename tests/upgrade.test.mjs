import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createClient} from '@libsql/client';
import {openDatabase,openRemoteDatabase} from '../server/database.mjs';
import {readDocument} from '../server/documents.mjs';
import {enrol,decide,correction,dashboard,mayReadLinkedFile} from '../server/policies.mjs';
import {accuracy,reviewCounts,reviewHints} from '../server/learning.mjs';
import {reminder} from '../server/reminders.mjs';
import {compareTerms,expiryWatchlist} from '../client/term-math.mjs';

// Runtime-generated fixtures belong only to this test process.
function pdf(pages,rotation=0) {
  const objs=['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(4+2*i)+' 0 R').join(' ')+'] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const lines of pages) {
    const content='BT /F 16 Tf 20 TL 40 750 Td '+lines.map((s,i)=>(i?'T* ':'')+'('+s+') Tj').join('\n')+' ET';
    objs.push('<< /Type /Page /Rotate '+rotation+' /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F 3 0 R >> >> /Contents '+(objs.length+2)+' 0 R >>',
      '<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream');
  }
  let text='%PDF-1.4\n'; const offsets=[0];
  for(let i=0;i<objs.length;i++){offsets.push(text.length);text+=(i+1)+' 0 obj\n'+objs[i]+'\nendobj\n';}
  const start=text.length;
  text+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
  return Buffer.from(text+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
}
const firstPage=['Two Wheeler Certificate of Motor Insurance','Insurer: Test Mutual','Policy No: QA-22661','Vehicle Registration: AP 39 AB 4821'];
const secondPage=['Valid From: 01/06/2026','Valid To: 18/12/2026','Total Premium: INR 1,250.50'];
const school=()=>pdf([['Board of Intermediate Education','Class XII - Statement of Marks','Subject code: Physics','Marks obtained: 95']]);

test('A class XII marksheet, a generic invoice and a blank image all fail the content gate',async()=>{
  for(const [content,reason] of [[school(),/academic marksheet/],[pdf([['Invoice for paper','Order number: 190231']]),/could not be identified/],
    [execFileSync('python3',['-I','-c',"from PIL import Image; import sys; Image.new('RGB',(40,40),'white').save(sys.stdout.buffer,'PNG')"]),/could not be identified/]]) {
    const result=await readDocument(content);
    assert.equal(result.eligible,false);assert.match(result.message,reason);assert.deepEqual(result.fields,{});
  }
});
test('PDF word locations use the actual page and enclose the printed premium',async()=>{
  const bytes=pdf([firstPage,secondPage]), read=await readDocument(bytes);
  assert.equal(read.eligible,true);assert.equal(read.pageCount,2);assert.equal(read.fields.premium,'1250.50');
  const {box,page}=read.anchors.premium;assert.equal(page,2);assert.equal(read.anchors.insurer.page,1);
  assert.ok(box.every(n=>n>=0 && n<=1));assert.ok(box[2]>0 && box[3]>0);
  const jpeg=await readDocument(bytes,2);assert.equal(jpeg.subarray(0,2).toString('hex'),'ffd8');
  const ink=execFileSync('python3',['-I','-c',
    "from PIL import Image; import sys,io,json; im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('L'); x,y,w,h=json.loads(sys.argv[1]); a,b,c,d=(round(k*v) for k,v in zip((x,y,x+w,y+h),(im.width,im.height,im.width,im.height))); print(sum(im.crop((a,b,c,d)).histogram()[:128]))",JSON.stringify(box)],{input:jpeg});
  assert.ok(Number(ink)>10);
});
test('Rotated PDF pages retain the source words and put the highlight over rendered ink',async()=>{
  for(const rotation of [90,180,270]) {
    const bytes=pdf([[...firstPage,...secondPage]],rotation);
    const result=await readDocument(bytes);
    assert.equal(result.fields.number,'QA-22661');
    const anchor=result.anchors.number;assert.equal(anchor.method,'PDF text');
    const jpeg=await readDocument(bytes,anchor.page);
    const amount=execFileSync('python3',['-I','-c',
      "import io,sys,json; from PIL import Image; i=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('L'); x,y,w,h=json.loads(sys.argv[1]); print(sum(i.crop((round(x*i.width),round(y*i.height),round((x+w)*i.width),round((y+h)*i.height))).histogram()[:128]))",
      JSON.stringify(anchor.box)],{input:jpeg});
    assert.ok(Number(amount)>10);
  }
});
test('A rasterised marksheet fails and a scanned policy yields OCR word coordinates',async()=>{
  for(const [bytes,ok] of [[school(),false],[pdf([[...firstPage,...secondPage]]),true]]) {
    const image=await readDocument(bytes,1), result=await readDocument(image);
    assert.equal(result.eligible,ok);
    if(ok){assert.equal(result.anchors.premium.method,'OCR');assert.equal(result.fields.premium,'1250.50');}
  }
});
function values(docId=randomUUID()) {
  return {plate:'AP39AB4821',insurer:'Test Mutual',number:'QA-22661',premium:'1250.50',
    starts:'2026-06-01',ends:'2026-12-18',covers:'Third party, Own damage',docId};
}
async function actors(db) {
  const users=[];
  for(const [name,role] of [['Owner','customer'],['Reviewer','staff'],['Other','customer']]) {
    const user={id:randomUUID(),role};
    await db.run('INSERT INTO accounts VALUES(?,?,?,?,?)',user.id,randomUUID()+'@test.invalid',name,role,1);
    users.push(user);
  }
  return users;
}
const status=n=>e=>e.status===n;
test('Corrections stay on one case, preserve both certificates and require the current reply before approval',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const [owner,staff,other]=await actors(db), f=values(), r=await enrol(db,owner,f);
  await correction(db,staff,r.requestId,{lastMessageId:0,field:'document',message:'Please replace the policy summary.'});
  await assert.rejects(decide(db,staff,r.requestId,{status:'approved'}),status(409));
  let [p]=await dashboard(db,owner);
  const ask=p.requests[0].messages[0];
  const revised={...f,docId:randomUUID(),premium:'1225.50'};
  const reply={fields:revised,message:'I have attached the corrected page.\nPlease review.',lastMessageId:ask.id};
  await assert.rejects(correction(db,other,r.requestId,reply),status(404));
  const both=await Promise.allSettled([correction(db,owner,r.requestId,reply),correction(db,owner,r.requestId,reply)]);
  assert.equal(both.filter(x=>x.status==='fulfilled').length,1);
  [p]=await dashboard(db,staff);
  const request=p.requests[0];assert.equal(request.paise,122550);assert.equal(request.doc_id,revised.docId);
  assert.equal(request.messages.length,2);assert.equal(await mayReadLinkedFile(db,staff,f.docId),true);
  assert.equal(await mayReadLinkedFile(db,other,revised.docId),false);
  await assert.rejects(decide(db,staff,r.requestId,{status:'approved',lastMessageId:ask.id}),status(409));
  assert.deepEqual(await reviewCounts(db),[]);
  const analysis=await readDocument(pdf([[...firstPage,...secondPage]]));
  await decide(db,staff,r.requestId,{...revised,status:'approved',reviewed:true,lastMessageId:request.messages[1].id},{_id:revised.docId,analysis});
  const scores=accuracy(await reviewCounts(db));
  assert.equal(scores.find(x=>x.field==='premium').corrected,1);assert.equal(scores.find(x=>x.field==='number').correct,1);
  assert.equal(accuracy(await reviewCounts(db)).reduce((n,x)=>n+x.correct+x.corrected,0),6);
  const term=(await dashboard(db,owner))[0].terms[0];assert.equal(term.paise,122550);
  const ics=await reminder(db,owner,term.id);assert.match(ics,/DTSTART;VALUE=DATE:20261218\r\n/);assert.match(ics,/TRIGGER:-P7D\r\n/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));assert.ok(ics.split('\r\n').every(l=>Buffer.byteLength(l)<=75));
  await assert.rejects(reminder(db,other,term.id),status(404));
});
test('A deleted upload cannot become linked by a later enrolment or correction',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const [owner,staff]=await actors(db), f=values();
  await db.run('INSERT INTO document_deletions VALUES(?,?)',f.docId,owner.id);
  await assert.rejects(enrol(db,owner,f),status(409));
  const other=values(), r=await enrol(db,owner,other);
  await correction(db,staff,r.requestId,{lastMessageId:0,field:'document',message:'Please send a clearer page.'});
  const ask=(await dashboard(db,owner))[0].requests[0].messages[0];
  await assert.rejects(correction(db,owner,r.requestId,{fields:f,lastMessageId:ask.id,message:'Updated copy.'}),status(409));
  assert.equal((await dashboard(db,owner))[0].requests[0].doc_id,other.docId);
});
test('The learned risk changes with staff labels and OCR features, and has an empty cold start',()=>{
  const analysis={fields:{number:'QA-22661'},anchors:{number:{method:'OCR',confidence:64}}};
  const common={field:'number',shape:'punctuated',method:'ocr'};
  const clean={...common,outcome:'correct',confidence:'high',n:8};
  const corrected={...common,outcome:'corrected',confidence:'low',n:4};
  assert.deepEqual(reviewHints([],analysis),[]);assert.deepEqual(reviewHints([clean],analysis),[]);
  assert.equal(reviewHints([clean,corrected],analysis)[0].field,'number');
  assert.deepEqual(reviewHints([clean,corrected],{...analysis,anchors:{number:{method:'OCR',confidence:98}}}),[]);
  assert.deepEqual(reviewHints([clean,{...corrected,outcome:'correct'}],analysis),[]);
});
test('Source-specific accuracy separates PDF text, scanned OCR, and unattributed missing fields',()=>{
  const rows=[{field:'insurer',method:'ocr',outcome:'correct',n:2},{field:'insurer',method:'pdf',outcome:'corrected',n:3},
    {field:'insurer',method:'mixed',outcome:'missing',n:1}];
  assert.deepEqual(accuracy(rows,'ocr').find(f=>f.field==='insurer'),{field:'insurer',correct:2,corrected:0,missing:0});
  assert.deepEqual(accuracy(rows,'pdf').find(f=>f.field==='insurer'),{field:'insurer',correct:0,corrected:3,missing:0});
  assert.deepEqual(accuracy(rows).find(f=>f.field==='insurer'),{field:'insurer',correct:2,corrected:3,missing:1});
});
test('Watchlist boundaries, contiguous renewals, changes in premium and cover comparisons',()=>{
  const previous={starts:'2026-01-01',ends:'2026-12-02',paise:10000,covers:['Own damage','Third party']};
  const next={starts:'2026-12-06',ends:'2027-12-05',paise:11500,covers:['third PARTY']};
  assert.deepEqual(compareTerms(previous,next),{gap:3,delta:1500,percent:15,absent:['Own damage']});
  assert.equal(compareTerms({...previous,paise:0},next).percent,null);
  assert.equal(compareTerms(previous,{...next,covers:[]}).absent,null);
  assert.equal(compareTerms(previous,{...next,starts:'2026-12-03'}).gap,0);
  const rows=expiryWatchlist([previous,{...previous,ends:'2027-01-01'},{...previous,ends:'2027-01-02'},
    {...previous,ends:'2026-12-01'}].map(term=>({terms:[term],plate:'TEST'})),'2026-12-02');
  assert.deepEqual(rows.map(x=>x.days),[0,30]);
  assert.equal(expiryWatchlist([{terms:[previous,{...next,starts:'2026-12-03'}]}],'2026-12-02').length,0);
  assert.equal(expiryWatchlist([{terms:[previous,next]}],'2026-12-02').length,1);
});
test('The libSQL adapter upgrades an existing database twice and preserves existing account and term IDs',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'motorlog-upgrade-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'old.sqlite'), old=new DatabaseSync(path);
  const schema=readFileSync(new URL('../server/schema.sql',import.meta.url),'utf8').split('CREATE TABLE IF NOT EXISTS correction_messages')[0];
  old.exec(schema);const owner=randomUUID(),policy=randomUUID(),request=randomUUID(),term=randomUUID(),doc=randomUUID();
  old.prepare('INSERT INTO accounts VALUES(?,?,?,?,?)').run(owner,'legacy@test.invalid','Previous customer','customer',1);
  old.prepare('INSERT INTO policies VALUES(?,?,?,?)').run(policy,owner,'AP39AB4821',1);
  old.prepare("INSERT INTO requests(id,policy_id,kind,status,created_at,reviewer_id,decided_at) VALUES(?,?,'renewal','approved',1,?,2)").run(request,policy,owner);
  old.prepare('INSERT INTO terms VALUES(?,?,?,?,?,?,?,?,?)').run(term,policy,request,'Test Mutual','OLD1','2025-02-01','2026-01-31',5000,doc);
  old.close();
  for(let i=0;i<2;i++){
    const db=await openRemoteDatabase(createClient({url:'file:'+path}));
    try{
      const [p]=await dashboard(db,{id:owner,role:'customer'});
      assert.equal(p.terms[0].id,term);assert.equal(p.terms[0].doc_id,doc);
      assert.deepEqual(p.requests[0].messages,[]);assert.deepEqual(p.terms[0].covers,[]);
      assert.deepEqual(await reviewCounts(db),[]);
    }finally{db.close();}
  }
});
