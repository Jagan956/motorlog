import { useState } from 'react';
import { post } from './api.js';
export default function Auth({onLogin}) {
  const [mode,setMode]=useState('login'), [address,setAddress]=useState(''), [name,setName]=useState('');
  const [challenge,setChallenge]=useState(''), [code,setCode]=useState(''), [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  function changeMode(next) { setMode(next); setChallenge(''); setCode(''); setError(''); }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if (challenge) {
        const data = await post('/auth/verify',{challengeId:challenge,code}); onLogin(data.user);
      } else {
        const data = await post('/auth/code',{mode,email:address,name}); setCode(''); setChallenge(data.challengeId);
      }
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <div className="signin-shell">
    <section className="brand-panel">
      <div className="wordmark"><i className="mark" aria-hidden="true">M</i>MotorLog</div>
      <div className="brand-intro"><p className="kicker">VEHICLE INSURANCE</p>
        <h1>Your vehicle <br/>policy desk.</h1>
        <p>Keep your certificates together, request a renewal and follow the staff decision as it happens.</p></div>
      <div className="brand-foot">Policy records &amp; renewal requests</div>
    </section>
    <section className="signin-card">
      {!challenge && <div className="tabs" aria-label="Account action">
        <button className={mode==='login'?'selected':''} onClick={()=>changeMode('login')} disabled={busy}>Sign in</button>
        <button className={mode==='register'?'selected':''} onClick={()=>changeMode('register')} disabled={busy}>Create account</button>
      </div>}
      <h2>{challenge?'Check your inbox':mode==='login'?'Welcome back':'Create your account'}</h2>
      <p className="muted">{challenge ? 'If this address is eligible, a six-digit code has been sent to '+address+'. It expires in ten minutes.'
        : mode==='login'?'Customers and staff sign in with a code sent to their email.':'Use the email address where you want to receive sign-in codes.'}</p>
      <form onSubmit={submit} className="stack">
        {!challenge && mode==='register' && <label>Full name<input autoComplete="name" required minLength="2" maxLength="80" value={name} onChange={e=>setName(e.target.value)}/></label>}
        {!challenge && <label>Email address<input type="email" autoComplete="email" required maxLength="254" value={address} onChange={e=>setAddress(e.target.value)}/></label>}
        {challenge && <label>Verification code<input autoFocus className="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy?'Please wait…':challenge?'Verify and open dashboard':'Email me a code'}</button>
        {challenge && <button type="button" className="link" disabled={busy} onClick={()=>changeMode(mode)}>Back to email / request another code</button>}
      </form>
    </section></div>;
}
