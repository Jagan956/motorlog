import { sessionUser } from './otp-store.mjs';
export function liveUpdates(db) {
  const clients = new Set();
  function forget(c) { clients.delete(c); c.res.end(); }
  let checking = false;
  const timer = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      await Promise.all([...clients].map(async c => {
        try {
          const user = await sessionUser(db,c.sid,c.user.id);
          if (!clients.has(c)) return;
          if (user) c.res.write(': heartbeat\n\n');
          else { c.res.write('event: expired\ndata: {}\n\n'); forget(c); }
        } catch { if (clients.has(c)) forget(c); }
      }));
    } finally { checking = false; }
  }, 20_000);
  timer.unref();
  return {
    subscribe(req,res) {
      res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform',
        Connection:'keep-alive','X-Accel-Buffering':'no'});
      res.flushHeaders();
      const c = {res,user:req.user,sid:req.sid};
      clients.add(c);
      // Refresh after reconnect so changes that happened offline are recovered from SQL.
      res.write('retry: 3000\nevent: changed\ndata: {}\n\n');
      res.on('close',() => clients.delete(c));
    },
    publish(owner) {
      for (const c of clients) if (c.user.role === 'staff' || c.user.id === owner) {
        c.res.write('event: changed\ndata: {}\n\n');
      }
    },
    publishTo(ids) {
      const members=new Set(ids);
      for(const c of clients) if(members.has(c.user.id)) c.res.write('event: changed\ndata: {}\n\n');
    },
    signOut(sid) {
      for (const c of clients) if (c.sid === sid) { c.res.write('event: expired\ndata: {}\n\n'); forget(c); }
    },
    close() { clearInterval(timer); for (const c of clients) forget(c); }
  };
}
