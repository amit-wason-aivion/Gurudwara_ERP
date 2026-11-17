import pg from 'pg';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
const { Pool, Client } = pg;
export const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined });
export const query = (text, params) => pool.query(text, params);
export async function ensureDatabase() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set before startup.');
  if (process.env.DB_AUTO_CREATE === 'false') return;
  const target = new URL(process.env.DATABASE_URL);
  const databaseName = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (!databaseName) throw new Error('DATABASE_URL must include a database name.');
  const ownerName = decodeURIComponent(target.username);
  const hasAdminUrl = Boolean(process.env.DATABASE_ADMIN_URL);
  const admin = new URL(process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL);
  admin.pathname = '/postgres';
  const client = new Client({ connectionString: admin.toString(), ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined });
  try {
    await client.connect();
    if (hasAdminUrl && ownerName) {
      const role = await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [ownerName]);
      if (!role.rowCount) {
        const password = decodeURIComponent(target.password);
        if (!password) throw new Error('DATABASE_URL must include a password so the app can create its PostgreSQL login role.');
        const identifier = `"${ownerName.replaceAll('"', '""')}"`;
        const literal = `'${password.replaceAll("'", "''")}'`;
        try {
          await client.query(`CREATE ROLE ${identifier} WITH LOGIN PASSWORD ${literal}`);
          console.log(`Created PostgreSQL login role ${ownerName}.`);
        } catch (error) { if (error.code !== '42710') throw error; }
      }
    }
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [databaseName]);
    if (!exists.rowCount) {
      const identifier = `"${databaseName.replaceAll('"', '""')}"`;
      const owner = ownerName ? ` OWNER "${ownerName.replaceAll('"', '""')}"` : '';
      try { await client.query(`CREATE DATABASE ${identifier}${owner}`); }
      catch (error) { if (error.code !== '42P04') throw error; }
      console.log(`Created PostgreSQL database ${databaseName}.`);
    }
  } catch (error) {
    if (error.code === '28000' && !hasAdminUrl) throw new Error(`Could not connect using DATABASE_URL. To create the missing PostgreSQL role ${ownerName}, set DATABASE_ADMIN_URL to a local PostgreSQL administrator connection string in .env.`);
    if (error.code === '42501' && hasAdminUrl) throw new Error(`DATABASE_ADMIN_URL connected, but its PostgreSQL account needs CREATEROLE to create login role ${ownerName} and CREATEDB to create database ${databaseName}.`);
    if (error.code === '42501') throw new Error(`Could not create database ${databaseName}: the PostgreSQL account needs CREATEDB, or set DATABASE_ADMIN_URL to an account that can create databases.`);
    throw error;
  } finally { await client.end(); }
}
export async function migrate() {
  const file = fileURLToPath(new URL('../migrations/001_initial.sql', import.meta.url));
  await pool.query(await readFile(file, 'utf8'));
}
export async function transaction(fn) {
  const client = await pool.connect();
  try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
  catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
