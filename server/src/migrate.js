import { migrate, pool } from './db.js';
try { await migrate(); console.log('Database migrations applied.'); }
catch (error) { console.error(error); process.exitCode = 1; }
finally { await pool.end(); }
