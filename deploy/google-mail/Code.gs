// Paste this file into a stand-alone Google Apps Script project owned by the sender.
function setupMotorLog() {
  var properties=PropertiesService.getScriptProperties();
  if (!properties.getProperty('MAIL_RELAY_SECRET')) {
    properties.setProperty('MAIL_RELAY_SECRET',(Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,''));
  }
  MailApp.getRemainingDailyQuota(); // Running setup prompts the owner for mail permission.
}
function jsonReply(ok) {
  return ContentService.createTextOutput(JSON.stringify({ok:ok})).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  try {
    if (!e.postData || e.postData.contents.length>1200) return jsonReply(false);
    var b=JSON.parse(e.postData.contents);
    if (!['otp','check'].includes(b.op) || !/^\d{13}$/.test(b.at) || Math.abs(Date.now()-Number(b.at))>120000 ||
        !/^[0-9a-f-]{36}$/i.test(b.id) || typeof b.email!=='string' || typeof b.code!=='string' ||
        typeof b.signature!=='string' || b.signature.length!==43) return jsonReply(false);
    var secret=PropertiesService.getScriptProperties().getProperty('MAIL_RELAY_SECRET');
    if (!secret) return jsonReply(false);
    var signed=[b.op,b.at,b.id,b.email,b.code].join('\n');
    var expected=Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(signed,secret)).replace(/=+$/,'');
    var diff=0;
    for (var i=0;i<expected.length;i++) diff|=expected.charCodeAt(i)^b.signature.charCodeAt(i);
    if (diff!==0) return jsonReply(false);
    if (b.op==='check') return jsonReply(MailApp.getRemainingDailyQuota()>0);
    if (!/^[^@\s<>,;:"\r\n]+@[^@\s<>,;:"\r\n]+\.[^@\s<>,;:"\r\n]+$/.test(b.email) ||
        b.email.length>254 || !/^\d{6}$/.test(b.code)) return jsonReply(false);
    var lock=LockService.getScriptLock();
    if (!lock.tryLock(5000)) return jsonReply(false);
    try {
      var cache=CacheService.getScriptCache();
      if (cache.get(b.id)) return jsonReply(true);
      MailApp.sendEmail(b.email,'Your MotorLog sign-in code',
        'Your MotorLog verification code is '+b.code+'. It expires in ten minutes.');
      cache.put(b.id,'sent',300);
    } finally {lock.releaseLock();}
    return jsonReply(true);
  } catch (error) {return jsonReply(false);}
}
