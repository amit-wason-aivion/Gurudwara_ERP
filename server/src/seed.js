import bcrypt from 'bcryptjs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, query, migrate } from './db.js';

export const roles = {
  admin: { dashboard: ['summary','collections','handovers','ledger','activity'], permissions: {} },
  pradhan: { dashboard: ['summary','collections','handovers','ledger','activity'], permissions: { 'handover.review': false } },
  treasurer: { dashboard: ['treasurer_summary','handovers','cash_bank','ledger'], permissions: {} },
  granthi: { dashboard: ['granthi_summary','collections','my_handovers'], permissions: { 'payment.create': true, 'handover.create': true } },
  member: { dashboard: ['summary','collections'], permissions: {} }
};

const families = [
  ['Singh Family','Harjit Singh','+91 98765 43210',2500],
  ['Kaur Family','Simran Kaur','+91 98765 43211',2000],
  ['Sharma Family','Raj Sharma','+91 98765 43212',1500],
  ['Gill Family','Manpreet Gill','+91 98765 43213',3000],
  ['Dhillon Family','Amandeep Dhillon','+91 98765 43214',2500]
];

export async function seedDefaults() {
  for (const [role, cfg] of Object.entries(roles)) {
    await query(`INSERT INTO role_settings(role,dashboard,permissions) VALUES($1,$2,$3) ON CONFLICT(role) DO NOTHING`, [role, JSON.stringify(cfg.dashboard), JSON.stringify(cfg.permissions)]);
  }
  // Refresh only the previous built-in defaults. Preserve any Admin customizations.
  await query(`UPDATE role_settings SET dashboard=$1 WHERE role='treasurer' AND dashboard='["summary","handovers","ledger"]'::jsonb`, [JSON.stringify(roles.treasurer.dashboard)]);
  await query(`UPDATE role_settings SET dashboard=$1 WHERE role='granthi' AND dashboard='["collections","my_handovers"]'::jsonb`, [JSON.stringify(roles.granthi.dashboard)]);
  await query(`UPDATE role_settings SET dashboard=$1 WHERE role='member' AND dashboard='["my_family"]'::jsonb`, [JSON.stringify(roles.member.dashboard)]);
  await query(`INSERT INTO app_settings(key,value) VALUES('collection',$1) ON CONFLICT(key) DO NOTHING`, [JSON.stringify({ sangrandDay: 1, timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata' })]);
  await query(`UPDATE app_settings SET value=jsonb_set(value,'{trackingStartMonth}','"2026-11"'::jsonb,true) WHERE key='collection' AND NOT (value ? 'trackingStartMonth')`);
}

export async function seedDemo() {
  await seedDefaults();
  const familyIds = [];
  for (const [name, contact, phone, amount] of families) {
    const existing = await query('SELECT id FROM families WHERE lower(name)=lower($1) ORDER BY created_at LIMIT 1', [name]);
    const row = existing.rows[0] || (await query(`INSERT INTO families(name,contact_name,phone,monthly_amount) VALUES($1,$2,$3,$4) RETURNING id`, [name,contact,phone,amount])).rows[0];
    familyIds.push(row.id);
  }

  const passwordHash = await bcrypt.hash('Gurudwara123!', 12);
  const demoUsers = [
    ['Administrator','admin@gurudwara.local','admin',null],
    ['Pradhan','pradhan@gurudwara.local','pradhan',null],
    ['Treasurer','treasurer@gurudwara.local','treasurer',null],
    ['Granthi','granthi@gurudwara.local','granthi',null],
    ['Member','member@gurudwara.local','member',familyIds[0]]
  ];
  for (const [name,email,role,familyId] of demoUsers) {
    await query(`INSERT INTO users(name,email,password_hash,role,family_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING`, [name,email,passwordHash,role,familyId]);
  }

  const date = new Date();
  date.setUTCDate(1);
  const month = date.toISOString().slice(0,10);
  const period = await query(`INSERT INTO collection_periods(month,label,sangrand_date,starts_on,ends_on) VALUES($1,to_char($1::date,'FMMonth YYYY'),$1,$1,(($1::date + interval '1 month')::date - 1)) ON CONFLICT(month) DO UPDATE SET month=EXCLUDED.month RETURNING id`, [month]);
  for (let i=0; i<familyIds.length; i++) {
    await query(`INSERT INTO obligations(period_id,family_id,expected_amount) VALUES($1,$2,$3) ON CONFLICT(period_id,family_id) DO NOTHING`, [period.rows[0].id,familyIds[i],families[i][3]]);
  }
  console.log('Demo data is ready. Demo accounts use password Gurudwara123!.');
}

export async function ensureBootstrapAdmin() {
  const email=process.env.BOOTSTRAP_ADMIN_EMAIL, password=process.env.BOOTSTRAP_ADMIN_PASSWORD, name=process.env.BOOTSTRAP_ADMIN_NAME||'Administrator';
  if (!email && !password) return;
  if (!email || !password || password.length<12) throw new Error('Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD (at least 12 characters) together.');
  const admins=await query("SELECT id FROM users WHERE role='admin' AND active=true LIMIT 1");
  if(admins.rowCount){console.log('An active Admin account already exists; bootstrap Admin creation skipped.');return;}
  const result=await query(`INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'admin') ON CONFLICT(email) DO NOTHING RETURNING id`,[name,email,await bcrypt.hash(password,12)]);
  if(!result.rows[0])throw new Error('The bootstrap Admin email already belongs to a different account.');
  await query(`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(NULL,'bootstrap_admin_created','user',$1,$2)`,[result.rows[0].id,JSON.stringify({email})]);
  console.log(`Created the initial Admin account for ${email}. Remove BOOTSTRAP_ADMIN_PASSWORD from the environment now.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await migrate(); await seedDemo(); }
  catch (error) { console.error(error); process.exitCode = 1; }
  finally { await pool.end(); }
}
