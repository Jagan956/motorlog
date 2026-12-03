// Runtime-generated fixtures belong only to this test process.
export function pdf(pages,rotation=0) {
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
