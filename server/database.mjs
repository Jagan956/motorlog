import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { clean, emailAddress, requireValue } from './validation.mjs';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), {recursive:true});
  const connection = new DatabaseSync(path);
  connection.exec(schema);
  const query = {
    get:(sql,...args)=>connection.prepare(sql).get(...args),
    all:(sql,...args)=>connection.prepare(sql).all(...args),
    run:(sql,...args)=>connection.prepare(sql).run(...args)
  };
  // No request may accidentally use someone else's SQLite transaction across an await.
  let tail = Promise.resolve();
  const enqueue = work => {
    const result = tail.then(work);
    tail = result.catch(()=>{});
    return result;
  };
  return {
    get:(...args)=>enqueue(()=>query.get(...args)),
    all:(...args)=>enqueue(()=>query.all(...args)),
    run:(...args)=>enqueue(()=>query.run(...args)),
    transaction:(work, mode='write')=>enqueue(async()=>{
      connection.exec(mode === 'read' ? 'BEGIN' : 'BEGIN IMMEDIATE');
      try {
        const result = await work(query);
        connection.exec('COMMIT');
        return result;
      } catch (error) { connection.exec('ROLLBACK'); throw error; }
    }),
    close:()=>enqueue(()=>connection.close())
  };
}
function remoteQueries(executor) {
  const execute = (sql,args) => executor.execute({sql,args});
  return {
    async get(sql,...args) { return (await execute(sql,args)).rows[0]; },
    async all(sql,...args) { return (await execute(sql,args)).rows; },
    async run(sql,...args) { return {changes:(await execute(sql,args)).rowsAffected}; }
  };
}
// Accepting a driver client also lets the contract be tested without cloud credentials.
export async function openRemoteDatabase(client) {
  const definitions = schema.split(';').map(s=>s.trim()).filter(s=>s && !s.startsWith('PRAGMA'));
  try {
    await client.batch(definitions,'write');
    return {
      ...remoteQueries(client),
      async transaction(work,mode='write') {
        const tx = await client.transaction(mode);
        try {
          const result = await work(remoteQueries(tx));
          await tx.commit();
          return result;
        } catch (error) {
          if (!tx.closed) await tx.rollback().catch(()=>{});
          throw error;
        } finally { tx.close(); }
      },
      close:()=>client.close()
    };
  } catch (error) { client.close(); throw error; }
}
export async function connectDatabase(config) {
  if (!config.remoteSql) return openDatabase(config.sqlPath);
  const {createClient} = await import('@libsql/client');
  return openRemoteDatabase(createClient({url:config.remoteSql.url,authToken:config.remoteSql.token,intMode:'number'}));
}
export async function addStaff(db, name, address) {
  const email = emailAddress(address);
  const display = clean(name,'staff name',2,80);
  return db.transaction(async tx=>{
    const existing = await tx.get('SELECT role FROM accounts WHERE email=?',email);
    requireValue(!existing || existing.role === 'staff',409,'This address belongs to a customer. Use a separate staff mailbox.');
    if (!existing) await tx.run('INSERT INTO accounts VALUES(?,?,?,?,?)',randomUUID(),email,display,'staff',Date.now());
    return existing ? 'Staff access already exists.' : 'Staff access created. Verify the mailbox using Sign in.';
  });
}
