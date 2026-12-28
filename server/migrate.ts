import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before running the migration.');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
try { await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8')); console.log('Relay trip schema is ready.'); } finally { await pool.end(); }
