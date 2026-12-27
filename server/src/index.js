import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { pool, query, ensureDatabase, migrate, transaction } from './db.js';
import { ensureBootstrapAdmin, seedDefaults, seedDemo, roles as roleDefaults } from './seed.js';

const app = express();
app.use(helmet()); app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(',') || true })); app.use(express.json({ limit: '1mb' }));
const defaults = {
 admin: ['*'], pradhan: ['dashboard.read','families.read','collections.read','family.calendar.read','reports.read','handover.read'],
 treasurer: ['dashboard.read','families.read','collections.read','family.calendar.read','handover.read','handover.review','ledger.read','ledger.write','ledger.reverse','reports.read'],
 granthi: ['dashboard.read','families.read','collections.read','family.calendar.read','payment.create','payment.edit','handover.create','handover.read'],
 member: ['dashboard.read','families.read','collections.read','family.calendar.read','member.read']
};
async function audit(actor, action, type, id, details = {}, req) {
 await query('INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details,ip) VALUES($1,$2,$3,$4,$5,$6)', [actor?.id || null, action, type, id == null ? null : String(id), JSON.stringify(details), req?.ip || null]);
}
function auth(required = true) { return async (req,res,next) => {
  const raw = req.headers.authorization?.replace(/^Bearer\s+/i,'');
  if (!raw) return required ? res.status(401).json({ error: 'Authentication required' }) : next();
  try { const p = jwt.verify(raw, process.env.JWT_SECRET); const u = await query('SELECT id,name,email,role,family_id,active FROM users WHERE id=$1', [p.sub]); if (!u.rows[0]?.active) return res.status(401).json({error:'Account disabled'}); req.user = u.rows[0]; next(); }
  catch { res.status(401).json({ error: 'Invalid or expired session' }); }
}; }
async function allowed(user, permission) {
 if (user.role === 'admin') return true;
 const q = await query('SELECT permissions FROM role_settings WHERE role=$1', [user.role]);
 const custom = q.rows[0]?.permissions || {};
 if (Object.prototype.hasOwnProperty.call(custom,permission)) return custom[permission] === true;
 return (defaults[user.role] || []).includes(permission);
}
async function permissionsFor(user) {
 if (user.role === 'admin') return { '*': true };
 const q = await query('SELECT permissions FROM role_settings WHERE role=$1', [user.role]);
 const permissions = Object.fromEntries((defaults[user.role] || []).map(permission => [permission, true]));
 for (const [permission, enabled] of Object.entries(q.rows[0]?.permissions || {})) permissions[permission] = enabled === true;
 return permissions;
}
function permit(permission) { return async (req,res,next) => { if (await allowed(req.user, permission)) return next(); res.status(403).json({error:'Permission denied'}); }; }
function fail(res,error) { console.error(error); res.status(error.status || 500).json({error:error.status ? error.message : 'Unexpected server error'}); }
function required(value, name) { if (value === undefined || value === null || value === '') { const e = new Error(`${name} is required`); e.status=400; throw e; } }
function money(value, name='amount') { const n=Number(value); if (!Number.isFinite(n) || n < 0 || Math.round(n*100)!==n*100) { const e=new Error(`${name} must be a non-negative amount with at most two decimals`); e.status=400; throw e; } return n; }
const wrap = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
app.get('/api/health', (req,res)=>res.json({ status:'ok' }));
app.post('/api/auth/login', wrap(async (req,res)=>{
 const { email,password }=req.body; required(email,'Email'); required(password,'Password');
 const row=await query('SELECT * FROM users WHERE lower(email)=lower($1)',[email]); const u=row.rows[0];
 if (!u || !u.active || !(await bcrypt.compare(password,u.password_hash))) { await audit(null,'login_failed','user',email,{email},req); return res.status(401).json({error:'Email or password is incorrect'}); }
 const token=jwt.sign({sub:u.id},process.env.JWT_SECRET,{expiresIn:process.env.JWT_EXPIRES_IN || '8h'});
 await audit(u,'login','user',u.id,{},req); res.json({token,user:{id:u.id,name:u.name,email:u.email,role:u.role,family_id:u.family_id,permissions:await permissionsFor(u)}});
}));
app.get('/api/auth/me',auth(),wrap(async(req,res)=>res.json({user:{...req.user,permissions:await permissionsFor(req.user)}})));
app.post('/api/auth/password',auth(),wrap(async(req,res)=>{
 required(req.body.currentPassword,'Current password'); required(req.body.newPassword,'New password');
 if (req.body.newPassword.length<12) return res.status(400).json({error:'New password must be at least 12 characters'});
 const q=await query('SELECT password_hash FROM users WHERE id=$1',[req.user.id]); if (!(await bcrypt.compare(req.body.currentPassword,q.rows[0].password_hash))) return res.status(400).json({error:'Current password is incorrect'});
 await query('UPDATE users SET password_hash=$1 WHERE id=$2',[await bcrypt.hash(req.body.newPassword,12),req.user.id]); await audit(req.user,'password_changed','user',req.user.id,{},req); res.json({ok:true});
}));

app.get('/api/dashboard',auth(),wrap(async(req,res)=>{
 const month=req.query.month || new Date().toISOString().slice(0,7)+'-01';
 const granthi=req.user.role==='granthi',args=granthi?[month,req.user.id]:[month];
 const totals=await query(`WITH targets AS (SELECT o.id,o.family_id,o.expected_amount,o.adjustment FROM obligations o JOIN collection_periods cp ON cp.id=o.period_id WHERE cp.month=$1::date AND o.active=true) SELECT (SELECT COALESCE(sum(expected_amount+adjustment),0) FROM targets) expected,(SELECT COALESCE(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0) FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id JOIN targets t ON t.id=pa.obligation_id) collected,(SELECT COALESCE(sum(pa.amount) FILTER(WHERE p.status<>'reversed' ${granthi?'AND p.collected_by=$2':''}),0) FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id JOIN targets t ON t.id=pa.obligation_id) my_collected,(SELECT count(*) FROM targets) families`,args);
 const handoverArgs=granthi?[month,req.user.id]:[month],handoverOwner=granthi?' AND created_by=$2':'';
 const handovers=await query(`SELECT status,count(*)::int count,coalesce(sum(total_amount),0) amount FROM handovers WHERE created_at >= date_trunc('month',$1::date)${handoverOwner} GROUP BY status`,handoverArgs);
 const ledger=await query(`SELECT kind,coalesce(sum(amount),0) amount FROM ledger_entries WHERE date_trunc('month',entry_date::timestamp)=$1::date AND reversed_at IS NULL${granthi?' AND entered_by=$2':''} GROUP BY kind`,granthi?[month,req.user.id]:[month]);
 const waiting=await query(`SELECT count(*)::int count,coalesce(sum(total_amount),0) amount FROM handovers WHERE status='submitted' AND created_at>=date_trunc('month',$1::date)${handoverOwner}` ,handoverArgs);
 const verified=await query(`SELECT count(*)::int count,coalesce(sum(total_amount),0) amount FROM handovers WHERE status='accepted' AND created_at>=date_trunc('month',$1::date)${handoverOwner}` ,handoverArgs);
 const activity=await query(`SELECT a.id,a.action,a.entity_type,a.entity_id,a.details,a.created_at,u.name actor_name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 8`);
 const familyBalances=await query(`SELECT f.id family_id,f.name family_name,o.expected_amount+o.adjustment expected,coalesce(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0) paid,o.expected_amount+o.adjustment-coalesce(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0) balance FROM obligations o JOIN collection_periods cp ON cp.id=o.period_id JOIN families f ON f.id=o.family_id LEFT JOIN payment_allocations pa ON pa.obligation_id=o.id LEFT JOIN payments p ON p.id=pa.payment_id WHERE cp.month=$1::date AND o.active=true GROUP BY o.id,f.id HAVING o.expected_amount+o.adjustment>coalesce(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0) ORDER BY f.name`,[month]);
 const cashBank=await query(`SELECT bucket,coalesce(sum(amount),0) amount FROM (SELECT CASE WHEN lower(method)='cash' THEN 'cash' ELSE 'bank' END bucket,amount FROM ledger_entries WHERE date_trunc('month',entry_date::timestamp)=$1::date AND kind='income' AND reversed_at IS NULL UNION ALL SELECT CASE WHEN lower(p.method)='cash' THEN 'cash' ELSE 'bank' END, p.amount FROM payments p JOIN handover_payments hp ON hp.payment_id=p.id JOIN handovers h ON h.id=hp.handover_id WHERE h.status='accepted' AND date_trunc('month',h.created_at)=$1::date UNION ALL SELECT CASE WHEN lower(method)='cash' THEN 'cash' ELSE 'bank' END,-amount FROM ledger_entries WHERE date_trunc('month',entry_date::timestamp)=$1::date AND kind='expense' AND reversed_at IS NULL) x GROUP BY bucket`,[month]);
 const cfg=await query('SELECT dashboard FROM role_settings WHERE role=$1',[req.user.role]);
 const expected=Number(totals.rows[0].expected||0),collected=Number(totals.rows[0].collected||0);
 const privateRole=req.user.role==='member';
 res.json({month,sections:cfg.rows[0]?.dashboard || [],totals:{...totals.rows[0],outstanding:Math.max(0,expected-collected),collection_percentage:expected?Math.round(collected/expected*100):0},handovers:privateRole?[]:handovers.rows,ledger:privateRole?[]:ledger.rows,awaiting_review:privateRole?{count:0,amount:0}:waiting.rows[0],verified:privateRole?{count:0,amount:0}:verified.rows[0],family_balances:familyBalances.rows,cash_bank:privateRole?[]:cashBank.rows,recent_activity:privateRole?[]:activity.rows});
}));
app.get('/api/families',auth(),permit('families.read'),wrap(async(req,res)=>{
 const q=req.user.role==='member'
  ? await query(`SELECT id,name,NULL::text contact_name,NULL::text phone,NULL::text email,NULL::numeric monthly_amount,active,NULL::text notes FROM families WHERE active=true ORDER BY name`)
  : await query(`SELECT f.* FROM families f ${req.query.all==='true'?'':'WHERE f.active=true'} ORDER BY f.name`);
 res.json(q.rows);
}));
app.get('/api/family-calendar/families',auth(),permit('family.calendar.read'),wrap(async(req,res)=>{
 const q=req.user.role==='member'
  ? await query('SELECT id,name,ugrahi_start_month FROM families WHERE active=true AND id=$1 ORDER BY name',[req.user.family_id])
  : await query('SELECT id,name,ugrahi_start_month FROM families WHERE active=true ORDER BY name');
 res.json(q.rows);
}));
app.get('/api/family-calendar',auth(),permit('family.calendar.read'),wrap(async(req,res)=>{
 const year=String(req.query.year||'');
 const familyId=String(req.query.family||'');
 if(!/^\d{4}$/.test(year)||Number(year)<1900||Number(year)>2200){const e=new Error('Year must be between 1900 and 2200');e.status=400;throw e;}
 required(familyId,'Family');
 if(req.user.role==='member'&&req.user.family_id!==familyId){const e=new Error('You can only view your own family calendar');e.status=403;throw e;}
 const family=await query('SELECT id,name FROM families WHERE id=$1 AND ($2::boolean=false OR active=true)',[familyId,req.user.role==='member']);
 if(!family.rows[0]){const e=new Error('Family not found');e.status=404;throw e;}
 const settings=await query("SELECT value FROM app_settings WHERE key='collection'");
 const trackingStartMonth=String(settings.rows[0]?.value?.trackingStartMonth||'2026-11');
 const values=[familyId,`${year}-01-01`];
 const collectorReceiptFilter=req.user.role==='granthi'?'AND p.collected_by=$3':'';
 const collectorAllocationFilter=req.user.role==='granthi'?'AND ap.collected_by=$3':'';
 if(req.user.role==='granthi')values.push(req.user.id);
 const result=await query(`SELECT EXTRACT(MONTH FROM months.month)::int AS month_number,
   COALESCE(MAX(o.expected_amount+o.adjustment),MAX(CASE WHEN months.month>=f.ugrahi_start_month THEN f.monthly_amount ELSE 0 END),0) expected_amount,
   COALESCE(MAX(receipts.amount_received),0) amount_received,
   COALESCE(MAX(allocations.allocated_amount),0) allocated_amount,
   COALESCE(MAX(receipts.payment_count),0)::int payment_count,
   MAX(receipts.first_received_at) first_received_at,MAX(receipts.last_received_at) last_received_at,
   COALESCE(MAX(allocations.advance_amount),0) advance_amount,COALESCE(MAX(allocations.advance_count),0)::int advance_count,
   MAX(allocations.advance_first_received_at) advance_first_received_at,MAX(allocations.advance_last_received_at) advance_last_received_at
  FROM generate_series($2::date,($2::date+interval '11 months'),interval '1 month') months(month)
  LEFT JOIN families f ON f.id=$1
  LEFT JOIN collection_periods cp ON cp.month=months.month
  LEFT JOIN obligations o ON o.period_id=cp.id AND o.family_id=$1 AND o.active=true
  LEFT JOIN LATERAL (SELECT COALESCE(sum(p.amount),0) amount_received,count(*)::int payment_count,min(p.paid_at) first_received_at,max(p.paid_at) last_received_at FROM payments p JOIN obligations ro ON ro.id=p.obligation_id WHERE ro.family_id=$1 AND date_trunc('month',p.paid_at AT TIME ZONE 'Asia/Kolkata')=months.month AND p.status<>'reversed' ${collectorReceiptFilter}) receipts ON true
  LEFT JOIN LATERAL (SELECT COALESCE(sum(pa.amount),0) allocated_amount,
    COALESCE(sum(pa.amount) FILTER(WHERE date_trunc('month',ap.paid_at AT TIME ZONE 'Asia/Kolkata')<months.month),0) advance_amount,
    COALESCE((count(DISTINCT ap.id) FILTER(WHERE date_trunc('month',ap.paid_at AT TIME ZONE 'Asia/Kolkata')<months.month))::int,0) advance_count,
    min(ap.paid_at) FILTER(WHERE date_trunc('month',ap.paid_at AT TIME ZONE 'Asia/Kolkata')<months.month) advance_first_received_at,
    max(ap.paid_at) FILTER(WHERE date_trunc('month',ap.paid_at AT TIME ZONE 'Asia/Kolkata')<months.month) advance_last_received_at
   FROM payment_allocations pa JOIN payments ap ON ap.id=pa.payment_id WHERE pa.obligation_id=o.id AND ap.status<>'reversed' ${collectorAllocationFilter}) allocations ON true
  GROUP BY months.month,f.monthly_amount ORDER BY months.month`,values);
 res.json({family:family.rows[0],year:Number(year),tracking_start_month:trackingStartMonth,months:result.rows});
}));
app.post('/api/families',auth(),permit('family.write'),wrap(async(req,res)=>{
 const {name,contact_name,phone,email,monthly_amount=0,ugrahi_start_month,notes}=req.body; required(name,'Family name');required(ugrahi_start_month,'Ugrahi start month');const amount=money(monthly_amount);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ugrahi_start_month))){const e=new Error('Ugrahi start month must use YYYY-MM format');e.status=400;throw e;}
 const q=await query(`INSERT INTO families(name,contact_name,phone,email,monthly_amount,ugrahi_start_month,notes) VALUES($1,$2,$3,$4,$5,$6::date,$7) RETURNING *`,[name,contact_name||null,phone||null,email||null,amount,`${ugrahi_start_month}-01`,notes||null]); await audit(req.user,'family_created','family',q.rows[0].id,{name,monthly_amount:amount,ugrahi_start_month},req); res.status(201).json(q.rows[0]);
}));
app.put('/api/families/:id',auth(),permit('family.write'),wrap(async(req,res)=>{
 const {name,contact_name,phone,email,monthly_amount,ugrahi_start_month,amount_effective_month,notes,active}=req.body; required(name,'Family name'); const amount=money(monthly_amount);
 if(ugrahi_start_month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ugrahi_start_month))){const e=new Error('Ugrahi start month must use YYYY-MM format');e.status=400;throw e;}
 if(amount_effective_month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(amount_effective_month))){const e=new Error('Monthly ugrahi effective month must use YYYY-MM format');e.status=400;throw e;}
 const q=await transaction(async c=>{
  const current=(await c.query('SELECT * FROM families WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
  if(!current)return {rows:[]};
  const amountChanged=Number(current.monthly_amount)!==amount;
  const previousStart=monthKey(current.ugrahi_start_month);
  const requestedStart=ugrahi_start_month||previousStart;
  const startChanged=requestedStart!==previousStart;
  if(amountChanged&&!amount_effective_month){const e=new Error('Choose the month when the new monthly ugrahi starts');e.status=400;throw e;}
  const updated=await c.query(`UPDATE families SET name=$1,contact_name=$2,phone=$3,email=$4,monthly_amount=$5,notes=$6,active=COALESCE($7,active),ugrahi_start_month=COALESCE($8::date,ugrahi_start_month),updated_at=now() WHERE id=$9 RETURNING *`,[name,contact_name||null,phone||null,email||null,amount,notes||null,active,ugrahi_start_month?`${ugrahi_start_month}-01`:null,req.params.id]);
  const family=updated.rows[0],start=monthKey(family.ugrahi_start_month);
  if(startChanged){
   const today=await c.query("SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata')::date AS collection_month");
   await c.query('UPDATE obligations o SET active=false FROM collection_periods cp WHERE cp.id=o.period_id AND o.family_id=$1 AND cp.month >= $2::date AND cp.month < $3::date',[family.id,today.rows[0].collection_month,`${start}-01`]);
   await c.query('UPDATE obligations o SET active=true FROM collection_periods cp WHERE cp.id=o.period_id AND o.family_id=$1 AND cp.month >= $2::date',[family.id,`${start}-01`]);
  }
  if(amountChanged){
   await ensureCollectionPeriod(c,amount_effective_month);
   await c.query(`UPDATE obligations o SET expected_amount=$1,updated_at=now() FROM collection_periods cp WHERE cp.id=o.period_id AND o.family_id=$2 AND o.active=true AND cp.month >= $3::date`,[amount,family.id,`${amount_effective_month}-01`]);
  }
  if(startChanged||amountChanged)await c.query(`INSERT INTO obligations(period_id,family_id,expected_amount) SELECT cp.id,f.id,f.monthly_amount FROM collection_periods cp JOIN families f ON f.id=$1 WHERE f.active=true AND cp.month>=f.ugrahi_start_month ON CONFLICT(period_id,family_id) DO NOTHING`,[family.id]);
  if(startChanged||amountChanged)await rebalanceFamilyPayments(c,family.id);
  return updated;
 }); if(!q.rows[0])return res.status(404).json({error:'Family not found'}); await audit(req.user,'family_updated','family',req.params.id,req.body,req); res.json(q.rows[0]);
}));
app.post('/api/families/:id/merge',auth(),permit('family.write'),wrap(async(req,res)=>{
 const target=req.body.target_family_id; required(target,'target_family_id'); if(target===req.params.id)return res.status(400).json({error:'Choose a different target family'});
 await transaction(async c=>{ const src=(await c.query('SELECT id,name FROM families WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0]; const dst=(await c.query('SELECT id FROM families WHERE id=$1 FOR UPDATE',[target])).rows[0]; if(!src||!dst){const e=new Error('Family not found');e.status=404;throw e;} await c.query(`UPDATE obligations SET family_id=$1 WHERE family_id=$2 AND NOT EXISTS(SELECT 1 FROM obligations o2 WHERE o2.family_id=$1 AND o2.period_id=obligations.period_id)`,[target,req.params.id]); await c.query('UPDATE users SET family_id=$1 WHERE family_id=$2',[target,req.params.id]); await c.query('UPDATE families SET active=false,notes=concat_ws(E\'\\n\',notes,$2),updated_at=now() WHERE id=$1',[req.params.id,`Merged into ${target}`]); });
 await audit(req.user,'family_merged','family',req.params.id,{target_family_id:target},req);res.json({ok:true});
}));
async function ensureCollectionPeriod(c,month){
 if(!/^\d{4}-\d{2}$/.test(month)){const e=new Error('Month must use YYYY-MM format');e.status=400;throw e;}const monthNumber=Number(month.slice(5,7));if(monthNumber<1||monthNumber>12){const e=new Error('Month must be valid');e.status=400;throw e;}const setting=await c.query("SELECT value FROM app_settings WHERE key='collection'");const day=Math.min(31,Math.max(1,Number(setting.rows[0]?.value?.sangrandDay)||1));const sangDay=Math.min(day,new Date(Date.UTC(Number(month.slice(0,4)),monthNumber,0)).getUTCDate());const first=`${month}-01`,sang=`${month}-${String(sangDay).padStart(2,'0')}`;const next=new Date(`${first}T00:00:00Z`);next.setUTCMonth(next.getUTCMonth()+1);const nextDay=Math.min(day,new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate());next.setUTCDate(nextDay-1);const end=next.toISOString().slice(0,10);let p=await c.query(`INSERT INTO collection_periods(month,label,sangrand_date,starts_on,ends_on) VALUES($1,to_char($1::date,'FMMonth YYYY'),$2,$2,$3) ON CONFLICT(month) DO NOTHING RETURNING id`,[first,sang,end]);let periodId=p.rows[0]?.id;if(!periodId)periodId=(await c.query('SELECT id FROM collection_periods WHERE month=$1::date',[first])).rows[0]?.id;const obligations=await c.query(`INSERT INTO obligations(period_id,family_id,expected_amount) SELECT $1,id,monthly_amount FROM families WHERE active=true AND ugrahi_start_month<=$2::date ON CONFLICT(period_id,family_id) DO NOTHING`,[periodId,first]);return {period_id:periodId,created:obligations.rowCount};
}
function monthKey(value){if(value instanceof Date)return value.toISOString().slice(0,7);return String(value).slice(0,7);}
function monthOffset(month,offset){const [year,monthNumber]=month.split('-').map(Number);const date=new Date(Date.UTC(year,monthNumber-1+offset,1));return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`;}
async function allocatePayment(c,payment,startMonth,amount,maxMonths=120){
 let remaining=Math.round(Number(amount)*100);const allocated=[];
 for(let index=0;index<maxMonths&&remaining>0;index++){
  const month=monthOffset(startMonth,index),period=await ensureCollectionPeriod(c,month);
  const obligation=await c.query('SELECT id,expected_amount,adjustment FROM obligations WHERE period_id=$1 AND family_id=$2 AND active=true',[period.period_id,payment.family_id]);
  if(!obligation.rows[0])continue;
  const paid=await c.query(`SELECT COALESCE(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0) paid FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id WHERE pa.obligation_id=$1 AND pa.payment_id<>$2`,[obligation.rows[0].id,payment.id]);
  const due=Math.max(0,Math.round((Number(obligation.rows[0].expected_amount)+Number(obligation.rows[0].adjustment)-Number(paid.rows[0].paid))*100));
  const cents=Math.min(remaining,due);if(cents<=0)continue;
  await c.query('INSERT INTO payment_allocations(payment_id,obligation_id,amount) VALUES($1,$2,$3)',[payment.id,obligation.rows[0].id,cents/100]);
  allocated.push({month,amount:cents/100});remaining-=cents;
 }
 if(remaining>0){const e=new Error(`Payment exceeds available family balances across ${maxMonths} months`);e.status=400;throw e;}
 return allocated;
}
async function rebalanceFamilyPayments(c,familyId){
 await c.query(`DELETE FROM payment_allocations pa USING payments p,obligations o WHERE pa.payment_id=p.id AND p.obligation_id=o.id AND o.family_id=$1`,[familyId]);
 const payments=await c.query(`SELECT p.id,p.amount,p.status,o.family_id,cp.month FROM payments p JOIN obligations o ON o.id=p.obligation_id JOIN collection_periods cp ON cp.id=o.period_id WHERE o.family_id=$1 AND p.status<>'reversed' ORDER BY p.paid_at,p.created_at,p.id`,[familyId]);
 for(const payment of payments.rows)await allocatePayment(c,payment,monthKey(payment.month),payment.amount,120);
}
async function rebalanceExistingPayments(){
 const marker=await query("SELECT value FROM app_settings WHERE key='payment_allocation_version'");if(Number(marker.rows[0]?.value)===1)return;
 await transaction(async c=>{
  const current=await c.query("SELECT value FROM app_settings WHERE key='payment_allocation_version' FOR UPDATE");if(Number(current.rows[0]?.value)===1)return;
  await c.query('DELETE FROM payment_allocations');
  const families=await c.query('SELECT DISTINCT o.family_id FROM payments p JOIN obligations o ON o.id=p.obligation_id WHERE p.status<>\'reversed\'');
  for(const family of families.rows)await rebalanceFamilyPayments(c,family.family_id);
  await c.query("INSERT INTO app_settings(key,value) VALUES('payment_allocation_version','1'::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value");
 });
}
app.get('/api/periods',auth(),permit('collections.read'),wrap(async(req,res)=>res.json((await query('SELECT * FROM collection_periods ORDER BY month DESC LIMIT 36')).rows)));
app.get('/api/directory/users',auth(),permit('collections.read'),wrap(async(req,res)=>{if(req.user.role==='member')return res.status(403).json({error:'Permission denied'});res.json((await query('SELECT id,name,role FROM users WHERE active=true ORDER BY name')).rows)}));
app.post('/api/periods/generate',auth(),permit('period.write'),wrap(async(req,res)=>{
 const {month,sangrand_date,starts_on,ends_on}=req.body; required(month,'Month'); const m=`${month.slice(0,7)}-01`; const setting=await query("SELECT value FROM app_settings WHERE key='collection'"); const day=Math.min(31,Math.max(1,Number(setting.rows[0]?.value?.sangrandDay)||1)); const sangrandDay=Math.min(day,new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate()); const sang=sangrand_date||`${month.slice(0,7)}-${String(sangrandDay).padStart(2,'0')}`; const next=new Date(`${month.slice(0,7)}-01T00:00:00Z`); next.setUTCMonth(next.getUTCMonth()+1); const nextDay=Math.min(day,new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate()); next.setUTCDate(nextDay); next.setUTCDate(next.getUTCDate()-1); const start=starts_on||sang, end=ends_on||next.toISOString().slice(0,10);
 const result=await transaction(async c=>{const p=await c.query(`INSERT INTO collection_periods(month,label,sangrand_date,starts_on,ends_on) VALUES($1,to_char($1::date,'FMMonth YYYY'),$2,$3,$4) ON CONFLICT(month) DO UPDATE SET sangrand_date=EXCLUDED.sangrand_date,starts_on=EXCLUDED.starts_on,ends_on=EXCLUDED.ends_on RETURNING *`,[m,sang,start,end]); const n=await c.query(`INSERT INTO obligations(period_id,family_id,expected_amount) SELECT $1,id,monthly_amount FROM families WHERE active=true AND ugrahi_start_month<=$2::date ON CONFLICT(period_id,family_id) DO NOTHING`,[p.rows[0].id,m]); return {period:p.rows[0],created:n.rowCount};});
 await audit(req.user,'period_generated','period',result.period.id,{month:m,created:result.created},req);res.json(result);
}));
app.get('/api/collections',auth(),permit('collections.read'),wrap(async(req,res)=>{
 const {month,family,status,user,method}=req.query; const vals=[]; const where=[]; let i=0; const add=(expr,v)=>{vals.push(v);where.push(expr.replace('?',`$${++i}`));};
 if(month){const ym=month.slice(0,7);await transaction(c=>ensureCollectionPeriod(c,ym));add("cp.month=?::date",`${ym}-01`);} if(family)add('f.id=?',family); if(user)add('p.collected_by=?',user); if(method)add('p.method=?',method);
 const w=where.length?'WHERE '+where.join(' AND '):'';
 let q=await query(`SELECT o.id obligation_id,cp.month,f.id family_id,f.name family_name,o.expected_amount,o.adjustment,o.adjustment_reason,COALESCE(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0) received, (o.expected_amount+o.adjustment-COALESCE(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0)) balance,max(p.paid_at) last_payment,string_agg(DISTINCT u.name,', ') collectors,string_agg(DISTINCT p.status,', ') payment_status FROM obligations o JOIN collection_periods cp ON cp.id=o.period_id JOIN families f ON f.id=o.family_id LEFT JOIN payment_allocations pa ON pa.obligation_id=o.id LEFT JOIN payments p ON p.id=pa.payment_id LEFT JOIN users u ON u.id=p.collected_by ${w} GROUP BY o.id,cp.month,f.id ORDER BY cp.month DESC,f.name`,vals);
 let rows=q.rows.map(x=>({...x,collectors:['granthi','member'].includes(req.user.role)?null:x.collectors,status:Number(x.received)===0?'Pending':Number(x.balance)>0?'Partially Paid':'Paid'})); if(status)rows=rows.filter(x=>x.status.toLowerCase()===status.toLowerCase()); res.json(rows);
}));
app.get('/api/public/collections',wrap(async(req,res)=>{
 const month=String(req.query.month||'');if(!/^\d{4}-\d{2}$/.test(month)){const e=new Error('Month must use YYYY-MM format');e.status=400;throw e;}
 const monthDate=`${month}-01`;
 const settings=await query("SELECT value FROM app_settings WHERE key='collection'");
 const trackingStartMonth=String(settings.rows[0]?.value?.trackingStartMonth||'2026-11');
 const q=await query(`SELECT f.name family_name,
   CASE WHEN f.ugrahi_start_month<=$1::date THEN COALESCE(o.expected_amount+o.adjustment,f.monthly_amount) ELSE 0 END expected_amount,
   COALESCE(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0) received,
   max(p.paid_at) FILTER(WHERE p.status<>'reversed') last_payment
  FROM families f
  LEFT JOIN collection_periods cp ON cp.month=$1::date
  LEFT JOIN obligations o ON o.period_id=cp.id AND o.family_id=f.id AND o.active=true
  LEFT JOIN payment_allocations pa ON pa.obligation_id=o.id
  LEFT JOIN payments p ON p.id=pa.payment_id
  WHERE f.active=true
  GROUP BY f.id,f.name,f.ugrahi_start_month,f.monthly_amount,o.expected_amount,o.adjustment
  ORDER BY f.name`,[monthDate]);
 const rows=q.rows.map(row=>{const expected=Number(row.expected_amount||0),received=Number(row.received||0),balance=Math.max(0,expected-received);return {...row,balance,status:expected===0?'Not started':received===0?'Unpaid':balance>0?'Partially paid':'Paid'}});
 res.json({month,tracking_start_month:trackingStartMonth,rows});
}));
app.patch('/api/collections/:id',auth(),permit('collection.adjust'),wrap(async(req,res)=>{
 const {expected_amount,adjustment,adjustment_reason,active}=req.body; required(adjustment_reason,'Adjustment reason');
 const signedAdjustment=Number(adjustment); if(!Number.isFinite(signedAdjustment)||Math.round(signedAdjustment*100)!==signedAdjustment*100){const e=new Error('Adjustment must be a valid amount with at most two decimals');e.status=400;throw e;}
 const expected=money(expected_amount,'expected amount');if(expected+signedAdjustment<0){const e=new Error('Expected amount plus adjustment cannot be negative');e.status=400;throw e;}
 const q=await query('UPDATE obligations SET expected_amount=$1,adjustment=$2,adjustment_reason=$3,active=COALESCE($4,active),updated_at=now() WHERE id=$5 RETURNING *',[expected,signedAdjustment,adjustment_reason,active,req.params.id]); if(!q.rows[0])return res.status(404).json({error:'Collection row not found'}); await audit(req.user,'obligation_adjusted','obligation',req.params.id,req.body,req);res.json(q.rows[0]);
}));
app.post('/api/collections/:id/reconcile',auth(),permit('collection.adjust'),wrap(async(req,res)=>{
 const result=await transaction(async c=>{
  const obligation=(await c.query(`SELECT o.id,o.family_id,cp.month,f.name family_name FROM obligations o JOIN collection_periods cp ON cp.id=o.period_id JOIN families f ON f.id=o.family_id WHERE o.id=$1 FOR UPDATE OF o`,[req.params.id])).rows[0];
  if(!obligation){const e=new Error('Collection row not found');e.status=404;throw e;}
  await c.query('SELECT id FROM families WHERE id=$1 FOR UPDATE',[obligation.family_id]);
  const before=(await c.query(`SELECT count(DISTINCT p.id)::int payment_count,COALESCE(sum(p.amount),0) receipt_total FROM payments p JOIN obligations origin ON origin.id=p.obligation_id WHERE origin.family_id=$1 AND p.status<>'reversed'`,[obligation.family_id])).rows[0];
  await rebalanceFamilyPayments(c,obligation.family_id);
  const after=(await c.query(`SELECT COALESCE(sum(pa.amount),0) allocated_total FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id JOIN obligations o ON o.id=pa.obligation_id WHERE o.family_id=$1 AND p.status<>'reversed'`,[obligation.family_id])).rows[0];
  return {family_id:obligation.family_id,family_name:obligation.family_name,month:monthKey(obligation.month),payment_count:before.payment_count,receipt_total:Number(before.receipt_total),allocated_total:Number(after.allocated_total)};
 });
 await audit(req.user,'payments_reconciled','obligation',req.params.id,result,req);res.json(result);
}));
app.post('/api/payments',auth(),permit('payment.create'),wrap(async(req,res)=>{
 const {obligation_id,family_id,month,months,amount,paid_at,method='cash',note,reference}=req.body;const total=money(amount);if(!total)return res.status(400).json({error:'Amount must be greater than zero'});
 let startMonth=month;const covered=Array.isArray(months)&&months.length?months:null;
 if(covered){
  if(covered.length>12||covered.some(value=>!/^\d{4}-\d{2}$/.test(value))||new Set(covered).size!==covered.length){const e=new Error('Choose between 1 and 12 unique valid months');e.status=400;throw e;}
  const monthNumbers=covered.map(value=>Number(value.slice(0,4))*12+Number(value.slice(5,7))-1);
  if(covered.some((value,index)=>Number(value.slice(5,7))<1||Number(value.slice(5,7))>12||index>0&&monthNumbers[index]!==monthNumbers[index-1]+1)){const e=new Error('Covered months must be consecutive');e.status=400;throw e;}
  startMonth=covered[0];
 }
 if(!obligation_id&&family_id){
  required(startMonth,'Month');if(!/^\d{4}-\d{2}$/.test(startMonth)||Number(startMonth.slice(5,7))<1||Number(startMonth.slice(5,7))>12){const e=new Error('Month must use a valid YYYY-MM format');e.status=400;throw e;}
  const created=await transaction(async c=>{
   const family=await c.query('SELECT id FROM families WHERE id=$1 AND active=true FOR UPDATE',[family_id]);if(!family.rowCount){const e=new Error('Active family not found');e.status=404;throw e;}
   const period=await ensureCollectionPeriod(c,startMonth);const obligation=await c.query('SELECT id FROM obligations WHERE period_id=$1 AND family_id=$2',[period.period_id,family_id]);if(!obligation.rows[0]){const e=new Error(`No collection row for ${startMonth}`);e.status=409;throw e;}
   const receipt=await c.query(`INSERT INTO payments(obligation_id,amount,paid_at,method,note,reference,collected_by) VALUES($1,$2,COALESCE($3::timestamptz,now()),$4,$5,$6,$7) RETURNING *`,[obligation.rows[0].id,total,paid_at||null,method,note||null,reference||null,req.user.id]);
   const allocated=await allocatePayment(c,{...receipt.rows[0],family_id},startMonth,total,24);return {payment:receipt.rows[0],allocated};
  });
  await audit(req.user,'payment_collected','payment',created.payment.id,{amount:total,allocated_months:created.allocated.map(row=>row.month),family_id},req);return res.status(201).json(created.payment);
 }
 required(obligation_id,'obligation_id');
 const created=await transaction(async c=>{
  const owner=await c.query('SELECT o.id,o.family_id,cp.month FROM obligations o JOIN families f ON f.id=o.family_id JOIN collection_periods cp ON cp.id=o.period_id WHERE o.id=$1 AND o.active=true FOR UPDATE OF f',[obligation_id]);if(!owner.rows[0]){const e=new Error('Collection row not found');e.status=404;throw e;}
  const receipt=await c.query(`INSERT INTO payments(obligation_id,amount,paid_at,method,note,reference,collected_by) VALUES($1,$2,COALESCE($3::timestamptz,now()),$4,$5,$6,$7) RETURNING *`,[obligation_id,total,paid_at||null,method,note||null,reference||null,req.user.id]);
  const allocated=await allocatePayment(c,{...receipt.rows[0],family_id:owner.rows[0].family_id},monthKey(owner.rows[0].month),total,24);return {payment:receipt.rows[0],allocated};
 });
 await audit(req.user,'payment_collected','payment',created.payment.id,{amount:total,obligation_id,allocated_months:created.allocated.map(row=>row.month)},req);res.status(201).json(created.payment);
}));
app.patch('/api/payments/:id',auth(),permit('payment.edit'),wrap(async(req,res)=>{
 const amount=money(req.body.amount);if(!amount)return res.status(400).json({error:'Amount must be greater than zero'});const ownOnly=req.user.role==='granthi';
 const result=await transaction(async c=>{
  const current=await c.query(`SELECT p.*,o.family_id,cp.month FROM payments p JOIN obligations o ON o.id=p.obligation_id JOIN collection_periods cp ON cp.id=o.period_id WHERE p.id=$1 AND p.status='collected' AND ($2::boolean=false OR p.collected_by=$3) FOR UPDATE OF p`,[req.params.id,ownOnly,req.user.id]);
  if(!current.rows[0]){const e=new Error('Only unhanded payments can be edited, and Granthis can edit only their own');e.status=409;throw e;}
  const payment=current.rows[0];await c.query('SELECT id FROM families WHERE id=$1 FOR UPDATE',[payment.family_id]);
  const updated=await c.query('UPDATE payments SET amount=$1 WHERE id=$2 RETURNING *',[amount,payment.id]);
  await rebalanceFamilyPayments(c,payment.family_id);
  return {payment:updated.rows[0],previous_amount:payment.amount};
 });
 await audit(req.user,'payment_amount_updated','payment',req.params.id,{previous_amount:result.previous_amount,amount},req);res.json(result.payment);
}));
app.get('/api/payments',auth(),permit('collections.read'),wrap(async(req,res)=>{const vals=[],where=[];if(req.query.month){vals.push(`${req.query.month.slice(0,7)}-01`);where.push(`date_trunc('month',p.paid_at AT TIME ZONE 'Asia/Kolkata')=$${vals.length}::date`)}if(req.query.user){vals.push(req.query.user);where.push(`p.collected_by=$${vals.length}`)}if(req.query.method){vals.push(req.query.method);where.push(`p.method=$${vals.length}`)}if(req.user.role==='granthi'){vals.push(req.user.id);where.push(`p.collected_by=$${vals.length}`)}const fields=req.user.role==='member'?'p.id,p.amount,p.paid_at,p.method,p.status,f.name family_name,cp.month':'p.*,f.name family_name,cp.month,u.name collected_by_name';const q=await query(`SELECT ${fields} FROM payments p JOIN obligations o ON o.id=p.obligation_id JOIN families f ON f.id=o.family_id JOIN collection_periods cp ON cp.id=o.period_id JOIN users u ON u.id=p.collected_by ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY p.paid_at DESC LIMIT 500`,vals);res.json(q.rows)}));
app.get('/api/payment-history',auth(),permit('collections.read'),wrap(async(req,res)=>{
 const vals=[],where=[];const add=(clause,value)=>{vals.push(value);where.push(clause.replace('?',`$${vals.length}`))};
 if(req.query.month)add("date_trunc('month',p.paid_at AT TIME ZONE 'Asia/Kolkata')=?::date",`${req.query.month.slice(0,7)}-01`);
 if(req.query.family)add('f.id=?',req.query.family);
 if(req.query.status)add('p.status=?',req.query.status);
 if(req.query.method)add('p.method=?',req.query.method);
 if(req.query.user&&req.user.role!=='member')add('p.collected_by=?',req.query.user);
 if(req.user.role==='granthi')add('p.collected_by=?',req.user.id);
 const whereSql=where.length?`WHERE ${where.join(' AND ')}`:'';
 const count=await query(`SELECT count(*)::int total FROM payments p JOIN obligations o ON o.id=p.obligation_id JOIN families f ON f.id=o.family_id JOIN collection_periods cp ON cp.id=o.period_id ${whereSql}`,vals);
 const limit=Math.min(100,Math.max(1,Number(req.query.limit)||50)),offset=Math.max(0,Number(req.query.offset)||0),pageVals=[...vals,limit,offset];
 const fields=req.user.role==='member'?'p.id,p.amount,p.paid_at,p.method,p.status,f.name family_name,date_trunc(\'month\',p.paid_at AT TIME ZONE \'Asia/Kolkata\') AS "month"':'p.id,p.amount,p.paid_at,p.method,p.status,p.reference,p.note,f.name family_name,date_trunc(\'month\',p.paid_at AT TIME ZONE \'Asia/Kolkata\') AS "month",u.name collected_by_name';
 const rows=await query(`SELECT ${fields} FROM payments p JOIN obligations o ON o.id=p.obligation_id JOIN families f ON f.id=o.family_id JOIN collection_periods cp ON cp.id=o.period_id JOIN users u ON u.id=p.collected_by ${whereSql} ORDER BY p.paid_at DESC LIMIT $${vals.length+1} OFFSET $${vals.length+2}`,pageVals);
 res.json({rows:rows.rows,total:count.rows[0].total,limit,offset});
}));
app.post('/api/payments/:id/reverse',auth(),permit('payment.reverse'),wrap(async(req,res)=>{required(req.body.reason,'Reason');const ownOnly=req.user.role==='granthi';const result=await transaction(async c=>{const q=await c.query(`UPDATE payments p SET status='reversed',reversed_at=now(),reversal_reason=$1 FROM obligations o WHERE p.obligation_id=o.id AND p.id=$2 AND p.status='collected' AND ($3::boolean=false OR p.collected_by=$4) RETURNING p.*,o.family_id`,[req.body.reason,req.params.id,ownOnly,req.user.id]);if(!q.rows[0])return null;await c.query('SELECT id FROM families WHERE id=$1 FOR UPDATE',[q.rows[0].family_id]);await rebalanceFamilyPayments(c,q.rows[0].family_id);return q.rows[0]});if(!result)return res.status(409).json({error:'Only your own unhanded collected payments can be reversed'});await audit(req.user,'payment_reversed','payment',req.params.id,{reason:req.body.reason},req);res.json(result)}));

app.post('/api/handovers',auth(),permit('handover.create'),wrap(async(req,res)=>{
 const paymentIds=Array.isArray(req.body.payment_ids)?req.body.payment_ids:[],expenseIds=Array.isArray(req.body.expense_ids)?req.body.expense_ids:[],{note}=req.body;
 if(!paymentIds.length&&!expenseIds.length)return res.status(400).json({error:'Select at least one collected payment or expense'});
 const canIncludeAny=req.user.role==='admin';
 const result=await transaction(async c=>{
  const ps=await c.query(`SELECT id,amount FROM payments WHERE id=ANY($1::uuid[]) AND status='collected' AND ($2::boolean OR collected_by=$3) FOR UPDATE`,[paymentIds,canIncludeAny,req.user.id]);
  if(ps.rowCount!==paymentIds.length){const e=new Error('Selected payments must be your own collected payments and not already handed over');e.status=409;throw e;}
  const es=await c.query(`SELECT id,amount FROM ledger_entries WHERE id=ANY($1::uuid[]) AND kind='expense' AND reversed_at IS NULL AND ($2::boolean OR entered_by=$3) AND NOT EXISTS(SELECT 1 FROM handover_expenses he WHERE he.ledger_entry_id=ledger_entries.id) FOR UPDATE`,[expenseIds,canIncludeAny,req.user.id]);
  if(es.rowCount!==expenseIds.length){const e=new Error('Selected expenses must be your own active expenses and not already handed over');e.status=409;throw e;}
  const paymentAmount=ps.rows.reduce((sum,row)=>sum+Number(row.amount),0),expenseAmount=es.rows.reduce((sum,row)=>sum+Number(row.amount),0),total=paymentAmount-expenseAmount;
  const reference='HO-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+crypto.randomBytes(3).toString('hex').toUpperCase();
  const h=await c.query(`INSERT INTO handovers(reference,total_amount,payment_amount,expense_amount,note,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[reference,total,paymentAmount,expenseAmount,note||null,req.user.id]);
  for(const p of ps.rows){await c.query('INSERT INTO handover_payments(handover_id,payment_id) VALUES($1,$2)',[h.rows[0].id,p.id]);await c.query(`UPDATE payments SET status='handed_over' WHERE id=$1`,[p.id]);}
  for(const expense of es.rows)await c.query('INSERT INTO handover_expenses(handover_id,ledger_entry_id) VALUES($1,$2)',[h.rows[0].id,expense.id]);
  return h.rows[0];
 });
 await audit(req.user,'handover_submitted','handover',result.id,{reference:result.reference,total_amount:result.total_amount,payment_amount:result.payment_amount,expense_amount:result.expense_amount,payment_ids:paymentIds,expense_ids:expenseIds},req);res.status(201).json(result);
}));
app.get('/api/handovers',auth(),permit('handover.read'),wrap(async(req,res)=>{const ownOnly=req.user.role==='granthi';const q=await query(`SELECT h.*,u.name created_by_name,r.name reviewed_by_name FROM handovers h JOIN users u ON u.id=h.created_by LEFT JOIN users r ON r.id=h.reviewed_by WHERE ($1::boolean=false OR h.created_by=$2) ORDER BY h.created_at DESC LIMIT 500`,[ownOnly,req.user.id]);res.json(q.rows)}));
app.get('/api/handovers/:id/payments',auth(),permit('handover.read'),wrap(async(req,res)=>{const h=await query(`SELECT id FROM handovers WHERE id=$1 AND ($2::boolean=false OR created_by=$3)`,[req.params.id,req.user.role==='granthi',req.user.id]);if(!h.rowCount)return res.status(404).json({error:'Handover not found'});const [payments,expenses]=await Promise.all([query(`SELECT p.*,f.name family_name FROM handover_payments hp JOIN payments p ON p.id=hp.payment_id JOIN obligations o ON o.id=p.obligation_id JOIN families f ON f.id=o.family_id WHERE hp.handover_id=$1`,[req.params.id]),query(`SELECT l.*,u.name entered_by_name FROM handover_expenses he JOIN ledger_entries l ON l.id=he.ledger_entry_id JOIN users u ON u.id=l.entered_by WHERE he.handover_id=$1`,[req.params.id])]);res.json({payments:payments.rows,expenses:expenses.rows})}));
app.post('/api/handovers/:id/review',auth(),permit('handover.review'),wrap(async(req,res)=>{
 const {decision,reason}=req.body;if(!['accepted','disputed'].includes(decision))return res.status(400).json({error:'Decision must be accepted or disputed'});if(decision==='disputed'&&!reason?.trim())return res.status(400).json({error:'A reason is required when disputing'});
 const result=await transaction(async c=>{const h=await c.query(`SELECT * FROM handovers WHERE id=$1 FOR UPDATE`,[req.params.id]);if(!h.rows[0]){const e=new Error('Handover not found');e.status=404;throw e;}if(h.rows[0].status!=='submitted'){const e=new Error('This handover has already been reviewed');e.status=409;throw e;}const out=await c.query(`UPDATE handovers SET status=$1,discrepancy_reason=$2,reviewed_by=$3,reviewed_at=now() WHERE id=$4 RETURNING *`,[decision,reason||null,req.user.id,req.params.id]);await c.query(`UPDATE payments SET status=$1 WHERE id IN(SELECT payment_id FROM handover_payments WHERE handover_id=$2)`,[decision==='accepted'?'verified':'handed_over',req.params.id]);return out.rows[0];});
 await audit(req.user,`handover_${decision}`,'handover',req.params.id,{reason:reason||null},req);res.json(result);
}));
app.post('/api/ledger',auth(),wrap(async(req,res)=>{const {kind,category,amount,entry_date,method='cash',description,reference}=req.body;if(!['income','expense'].includes(kind))return res.status(400).json({error:'Kind must be income or expense'});const canWrite=await allowed(req.user,'ledger.write')||(kind==='expense'&&await allowed(req.user,'ledger.expense.write'));if(!canWrite)return res.status(403).json({error:'Permission denied'});required(category,'Category');required(description,'Description');const n=money(amount);if(!n)return res.status(400).json({error:'Amount must be greater than zero'});const q=await query(`INSERT INTO ledger_entries(kind,category,amount,entry_date,method,description,reference,entered_by) VALUES($1,$2,$3,COALESCE($4::date,current_date),$5,$6,$7,$8) RETURNING *`,[kind,category,n,entry_date||null,method,description,reference||null,req.user.id]);await audit(req.user,'ledger_entry_created',kind,q.rows[0].id,{amount:n,category},req);res.status(201).json(q.rows[0]);}));
app.get('/api/ledger',auth(),wrap(async(req,res)=>{
 const canReadAll=await allowed(req.user,'ledger.read');
 const canReadExpenses=await allowed(req.user,'ledger.expense.write');
 if(!canReadAll&&!canReadExpenses)return res.status(403).json({error:'Permission denied'});
 const {month,kind}=req.query,vals=[],cond=[];
 if(month){vals.push(`${month.slice(0,7)}-01`);cond.push(`date_trunc('month',entry_date::timestamp)=$${vals.length}::date`)}
 if(!canReadAll)cond.push(`kind='expense'`);
 else if(kind){vals.push(kind);cond.push(`kind=$${vals.length}`)}
 if(req.user.role==='granthi'){vals.push(req.user.id);cond.push(`entered_by=$${vals.length}`)}
 if(req.query.available_for_handover==='true')cond.push(`kind='expense' AND reversed_at IS NULL AND NOT EXISTS(SELECT 1 FROM handover_expenses he WHERE he.ledger_entry_id=l.id)`);
 const q=await query(`SELECT l.*,u.name entered_by_name,EXISTS(SELECT 1 FROM handover_expenses he WHERE he.ledger_entry_id=l.id) handed_over FROM ledger_entries l JOIN users u ON u.id=l.entered_by ${cond.length?'WHERE '+cond.join(' AND '):''} ORDER BY entry_date DESC,created_at DESC LIMIT 1000`,vals);
 res.json(q.rows)
}));
app.post('/api/ledger/:id/reverse',auth(),permit('ledger.reverse'),wrap(async(req,res)=>{required(req.body.reason,'Reason');const ownOnly=req.user.role==='granthi';const q=await query(`UPDATE ledger_entries SET reversed_at=now(),reversal_reason=$1 WHERE id=$2 AND reversed_at IS NULL AND ($3::boolean=false OR entered_by=$4) AND NOT EXISTS(SELECT 1 FROM handover_expenses he WHERE he.ledger_entry_id=ledger_entries.id) RETURNING *`,[req.body.reason,req.params.id,ownOnly,req.user.id]);if(!q.rows[0])return res.status(404).json({error:'Entry not found, not yours, or already handed over'});await audit(req.user,'ledger_entry_reversed','ledger',req.params.id,{reason:req.body.reason},req);res.json(q.rows[0])}));

app.get('/api/admin/users',auth(),permit('user.manage'),wrap(async(req,res)=>res.json((await query('SELECT id,name,email,role,family_id,active,created_at FROM users ORDER BY name')).rows)));
app.post('/api/admin/users',auth(),permit('user.manage'),wrap(async(req,res)=>{const {name,email,password,role,family_id}=req.body;if(!['admin','pradhan','treasurer','granthi','member'].includes(role))return res.status(400).json({error:'Invalid role'});required(name,'Name');required(email,'Email');if(!password||password.length<12)return res.status(400).json({error:'Password must be at least 12 characters'});const q=await query(`INSERT INTO users(name,email,password_hash,role,family_id) VALUES($1,$2,$3,$4,$5) RETURNING id,name,email,role,family_id,active`,[name,email,await bcrypt.hash(password,12),role,family_id||null]);await audit(req.user,'user_created','user',q.rows[0].id,{email,role},req);res.status(201).json(q.rows[0])}));
app.patch('/api/admin/users/:id',auth(),permit('user.manage'),wrap(async(req,res)=>{
 const {name,email,role,active,password}=req.body;const hasFamilyId=Object.prototype.hasOwnProperty.call(req.body,'family_id');
 if(role!==undefined&&!['admin','pradhan','treasurer','granthi','member'].includes(role))return res.status(400).json({error:'Invalid role'});
 if(name!==undefined)required(name,'Name');if(email!==undefined)required(email,'Email');
 if(password!==undefined&&(typeof password!=='string'||password.length<12))return res.status(400).json({error:'Password must be at least 12 characters'});
 if(req.params.id===req.user.id&&active===false)return res.status(400).json({error:'You cannot disable your own account'});
 const passwordHash=password?await bcrypt.hash(password,12):null;
 const q=await query(`UPDATE users SET name=COALESCE($1,name),email=COALESCE($2,email),role=COALESCE($3,role),family_id=CASE WHEN $4 THEN $5::uuid ELSE family_id END,active=COALESCE($6,active),password_hash=COALESCE($7,password_hash) WHERE id=$8 RETURNING id,name,email,role,family_id,active`,[name??null,email??null,role??null,hasFamilyId,req.body.family_id||null,active??null,passwordHash,req.params.id]);
 if(!q.rows[0])return res.status(404).json({error:'User not found'});
 const details={...req.body};delete details.password;await audit(req.user,'user_updated','user',req.params.id,details,req);res.json(q.rows[0]);
}));
app.get('/api/admin/settings',auth(),permit('settings.manage'),wrap(async(req,res)=>{const [roles,settings]=await Promise.all([query('SELECT * FROM role_settings ORDER BY role'),query('SELECT * FROM app_settings ORDER BY key')]);res.json({roles:roles.rows,settings:settings.rows})}));
app.put('/api/admin/settings/roles/:role',auth(),permit('settings.manage'),wrap(async(req,res)=>{const {dashboard,permissions}=req.body;if(!defaults[req.params.role])return res.status(404).json({error:'Role not found'});const q=await query(`INSERT INTO role_settings(role,dashboard,permissions) VALUES($1,$2,$3) ON CONFLICT(role) DO UPDATE SET dashboard=EXCLUDED.dashboard,permissions=EXCLUDED.permissions RETURNING *`,[req.params.role,JSON.stringify(dashboard||[]),JSON.stringify(permissions||{})]);await audit(req.user,'role_settings_updated','role',req.params.role,req.body,req);res.json(q.rows[0])}));
app.post('/api/admin/settings/roles/:role/reset',auth(),permit('settings.manage'),wrap(async(req,res)=>{const cfg=roleDefaults[req.params.role];if(!cfg)return res.status(404).json({error:'Role not found'});const q=await query(`INSERT INTO role_settings(role,dashboard,permissions) VALUES($1,$2,$3) ON CONFLICT(role) DO UPDATE SET dashboard=EXCLUDED.dashboard,permissions=EXCLUDED.permissions RETURNING *`,[req.params.role,JSON.stringify(cfg.dashboard),JSON.stringify(cfg.permissions)]);await audit(req.user,'role_settings_reset','role',req.params.role,{dashboard:cfg.dashboard,permissions:cfg.permissions},req);res.json(q.rows[0])}));
app.put('/api/admin/settings/:key',auth(),permit('settings.manage'),wrap(async(req,res)=>{const q=await query(`INSERT INTO app_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value RETURNING *`,[req.params.key,JSON.stringify(req.body.value)]);await audit(req.user,'setting_updated','setting',req.params.key,req.body,req);res.json(q.rows[0])}));
app.get('/api/admin/audit',auth(),permit('audit.read'),wrap(async(req,res)=>res.json((await query(`SELECT a.*,u.name actor_name,f.name family_name,p.amount payment_amount,p.method payment_method,p.paid_at payment_date,p.reference receipt_reference FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id LEFT JOIN payments p ON p.id::text=a.entity_id LEFT JOIN families f ON f.id::text=COALESCE(a.details->>'family_id',(SELECT o.family_id::text FROM obligations o WHERE o.id=p.obligation_id)) ORDER BY a.created_at DESC LIMIT 500`)).rows)));
app.get('/api/reports/:type.csv',auth(),permit('reports.read'),wrap(async(req,res)=>{
 const type=req.params.type,month=req.query.month||new Date().toISOString().slice(0,7),monthDate=`${month.slice(0,7)}-01`;let q;
 if(type==='collections'||type==='outstanding'){
  const vals=[monthDate],where=['cp.month=$1::date','o.active=true'];
  if(req.query.family){vals.push(req.query.family);where.push(`f.id=$${vals.length}`)}
  if(req.query.user){vals.push(req.query.user);where.push(`p.collected_by=$${vals.length}`)}
  if(req.query.method){vals.push(req.query.method);where.push(`p.method=$${vals.length}`)}
  const received=`COALESCE(sum(pa.amount) FILTER(WHERE p.status<>'reversed'),0)`,due=`(o.expected_amount+o.adjustment)`;
  const having=[];if(type==='outstanding')having.push(`${due}>${received}`);
  if(req.query.status==='Pending')having.push(`${received}=0`);else if(req.query.status==='Partially Paid')having.push(`${received}>0 AND ${received}<${due}`);else if(req.query.status==='Paid')having.push(`${received}>=${due}`);
  const cols=type==='collections'?`cp.month,f.name family,o.expected_amount,o.adjustment,${received} received,${due}-${received} balance`:`cp.month,f.name family,${due} expected,${received} received,${due}-${received} balance`;
  q=await query(`SELECT ${cols} FROM obligations o JOIN collection_periods cp ON cp.id=o.period_id JOIN families f ON f.id=o.family_id LEFT JOIN payment_allocations pa ON pa.obligation_id=o.id LEFT JOIN payments p ON p.id=pa.payment_id WHERE ${where.join(' AND ')} GROUP BY cp.month,f.name,o.id ${having.length?`HAVING ${having.join(' AND ')}`:''} ORDER BY f.name`,vals);
 }
 else if(type==='handovers'){
  const vals=[monthDate],where=[`date_trunc('month',created_at)=$1::date`];if(req.query.status){vals.push(req.query.status.toLowerCase());where.push(`status=$${vals.length}`)}if(req.query.user){vals.push(req.query.user);where.push(`created_by=$${vals.length}`)}if(req.user.role==='granthi'){vals.push(req.user.id);where.push(`created_by=$${vals.length}`)}if(req.query.family||req.query.method){const conditions=[];if(req.query.family){vals.push(req.query.family);conditions.push(`o.family_id=$${vals.length}`)}if(req.query.method){vals.push(req.query.method);conditions.push(`p.method=$${vals.length}`)}where.push(`EXISTS(SELECT 1 FROM handover_payments hp JOIN payments p ON p.id=hp.payment_id JOIN obligations o ON o.id=p.obligation_id WHERE hp.handover_id=handovers.id AND ${conditions.join(' AND ')})`)}
  q=await query(`SELECT reference,status,payment_amount,expense_amount,total_amount,created_at,reviewed_at,discrepancy_reason FROM handovers WHERE ${where.join(' AND ')} ORDER BY created_at DESC`,vals);
 }
 else if(type==='income'||type==='expenses'){
  const vals=[type==='income'?'income':'expense',monthDate],where=['kind=$1',`date_trunc('month',entry_date::timestamp)=$2::date`];if(req.query.user){vals.push(req.query.user);where.push(`entered_by=$${vals.length}`)}if(req.user.role==='granthi'){vals.push(req.user.id);where.push(`entered_by=$${vals.length}`)}if(req.query.method){vals.push(req.query.method);where.push(`method=$${vals.length}`)}
  q=await query(`SELECT entry_date,category,amount,method,description,reference FROM ledger_entries WHERE ${where.join(' AND ')} AND reversed_at IS NULL ORDER BY entry_date DESC`,vals);
 }
 else return res.status(404).json({error:'Unknown report type'});
 const esc=v=>'"'+String(v??'').replaceAll('"','""')+'"';const fields=q.fields.map(f=>f.name);res.type('text/csv').attachment(`${type}-${month}.csv`).send([fields.map(esc).join(','),...q.rows.map(row=>fields.map(k=>esc(row[k])).join(','))].join('\r\n'));
}));
app.use((err,req,res,next)=>fail(res,err));
const port=Number(process.env.PORT)||4000;
try {
 if(!process.env.JWT_SECRET || process.env.JWT_SECRET==='replace-with-a-long-random-secret') console.warn('Set JWT_SECRET before production deployment.');
 await ensureDatabase();
 await migrate();
 await seedDefaults();
 await rebalanceExistingPayments();
 if(process.env.NODE_ENV==='production') await ensureBootstrapAdmin();
 else if(process.env.SEED_DEMO!=='false') await seedDemo();
 app.listen(port,()=>console.log(`Funds API listening on ${port}`));
}
catch(e){console.error('Database startup failed',e);process.exit(1)}
process.on('SIGTERM',async()=>{await pool.end();process.exit(0)});
