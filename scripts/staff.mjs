import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { connectDatabase, addStaff } from '../server/database.mjs';
import { settings } from '../server/config.mjs';
const rl = createInterface({input:stdin,output:stdout});
const db = await connectDatabase(settings());
try {
  const name = await rl.question('Staff name: ');
  const email = await rl.question('Real staff email (separate from the customer account): ');
  console.log(await addStaff(db,name,email));
} catch (err) { console.error(err.message); process.exitCode=1; }
finally { rl.close(); await db.close(); }
