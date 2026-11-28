import { createHmac, randomUUID } from 'node:crypto';
export function relayPayload(secret, op, challenge={}) {
  const message={op,at:String(Date.now()),id:challenge.id || randomUUID(),email:challenge.email || '',code:challenge.code || ''};
  const canonical=[message.op,message.at,message.id,message.email,message.code].join('\n');
  return {...message,signature:createHmac('sha256',secret).update(canonical).digest('base64url')};
}
export async function mailTransport(config) {
  if (config.relay) {
    async function request(op,challenge) {
      const signal=AbortSignal.timeout(28_000);
      let response=await fetch(config.relay.url,{method:'POST',redirect:'manual',signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify(relayPayload(config.relay.secret,op,challenge))});
      // Apps Script sends ContentService results through a one-time Google URL.
      if ([301,302,303].includes(response.status)) {
        const location=new URL(response.headers.get('Location') || '',config.relay.url);
        if (location.protocol!=='https:' || location.hostname!=='script.googleusercontent.com') throw new Error('Mail relay access is misconfigured.');
        response=await fetch(location,{signal,redirect:'error'});
      }
      if (!response.ok || (await response.json()).ok!==true) throw new Error('The mail relay did not accept the request.');
    }
    return {send:challenge=>request('otp',challenge), verify:()=>request('check'), close:()=>{}};
  }
  const {default:nodemailer}=await import('nodemailer');
  const smtp=config.smtp;
  const transport=nodemailer.createTransport({
    host:smtp.host,port:smtp.port,secure:smtp.port===465,requireTLS:smtp.port!==465,tls:{minVersion:'TLSv1.2'},
    auth:{user:smtp.user,pass:smtp.password},connectionTimeout:12_000,greetingTimeout:12_000,socketTimeout:20_000,
    disableFileAccess:true,disableUrlAccess:true
  });
  return {
    send:challenge=>transport.sendMail({from:smtp.from,to:challenge.email,subject:'Your MotorLog sign-in code',
      text:'Your MotorLog verification code is '+challenge.code+'. It expires in ten minutes.'}),
    verify:()=>transport.verify(),close:()=>transport.close()
  };
}
