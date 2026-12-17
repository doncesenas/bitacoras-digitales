import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Las fechas (tipo date) se devuelven como texto AAAA-MM-DD, sin convertir a zona horaria.
pg.types.setTypeParser(1082, (v: string) => v);

export type Pool = pg.Pool;
export type Client = pg.PoolClient;

/**
 * Conexión cifrada (necesaria en Supabase y otras bases administradas). No pongas `sslmode`
 * en DATABASE_URL: se configura aquí.
 *   DATABASE_SSL=off        sin cifrado (solo para una base local)
 *   DATABASE_SSL=require    cifrado y verifica el certificado del servidor
 *   DATABASE_SSL_CA=ruta    certificado raíz del proveedor (en Supabase: Settings > Database > SSL)
 */
function sslConfig(): pg.PoolConfig['ssl'] {
  const mode = (process.env.DATABASE_SSL ?? 'off').toLowerCase();
  if (mode === 'off') return undefined;
  if (mode !== 'require') throw new Error(`DATABASE_SSL no válido: ${mode} (usa off o require)`);
  const caPath = process.env.DATABASE_SSL_CA;
  return { rejectUnauthorized: true, ...(caPath ? { ca: readFileSync(caPath, 'utf8') } : {}) };
}

export function createPool(connectionString = process.env.DATABASE_URL): Pool {
  if (!connectionString) throw new Error('Falta DATABASE_URL');
  if (/[?&]sslmode=/.test(connectionString))
    throw new Error('Quita sslmode de DATABASE_URL y usa DATABASE_SSL / DATABASE_SSL_CA');
  return new pg.Pool({ connectionString, ssl: sslConfig(), max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
}

export async function withTx<T>(pool: Pool, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Aplica en orden los archivos .sql de /migrations que no se hayan aplicado. */
export async function migrate(pool: Pool): Promise<string[]> {
  await pool.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await pool.query('select name from schema_migrations')).rows.map((r) => r.name as string));
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(join(migrationsDir, f), 'utf8');
    await withTx(pool, async (c) => {
      await c.query(sql);
      await c.query('insert into schema_migrations (name) values ($1)', [f]);
    });
    applied.push(f);
  }
  return applied;
}
