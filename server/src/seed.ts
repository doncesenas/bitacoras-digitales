import { pathToFileURL } from 'node:url';
import { pilotTemplates } from '@bitacoras/core';
import bcrypt from 'bcryptjs';
import { createPool, migrate, withTx, type Client, type Pool } from './db.js';

/**
 * Datos de demostración del piloto (área de Residuos), con el organigrama de un laboratorio
 * con acreditación y aprobación. Todos los usuarios tienen PIN 1234.
 * Es idempotente: si ya existe algo, solo agrega lo que falte.
 */
export const DEMO_USERS = [
  { name: 'Ana López', initials: 'AL', email: 'ana@demo.lab', role: 'analista', title: 'Analista de Residuos', area: 'Residuos' },
  { name: 'Luis Delgado', initials: 'LD', email: 'luis@demo.lab', role: 'analista', title: 'Analista de Aguas', area: 'Aguas' },
  { name: 'Sergio Ramírez', initials: 'SR', email: 'sergio@demo.lab', role: 'gerente_area', title: 'Gerente del área de Residuos', area: 'Residuos' },
  { name: 'Carla Treviño', initials: 'CT', email: 'carla@demo.lab', role: 'calidad', title: 'Gerente de calidad de análisis y laboratorio', division: 'laboratorio' },
  { name: 'Patricia Garza', initials: 'PG', email: 'patricia@demo.lab', role: 'jefe', title: 'Jefa de laboratorio', division: 'laboratorio' },
  { name: 'Mario Cantú', initials: 'MC', email: 'mario@demo.lab', role: 'calidad', title: 'Gerente de calidad de muestreo', division: 'muestreo' },
  { name: 'Diana Salinas', initials: 'DS', email: 'diana@demo.lab', role: 'calidad_documental', title: 'Gerente de calidad de documentación ISO' },
  { name: 'Auditor EMA', initials: 'AE', email: 'auditor@demo.lab', role: 'auditor', title: 'Auditor externo (solo consulta)' },
] as const;

const DEMO_AREAS = [
  { name: 'Residuos', division: 'laboratorio' },
  { name: 'Aguas', division: 'laboratorio' },
  { name: 'Fuentes fijas', division: 'laboratorio' },
  { name: 'Muestreo', division: 'muestreo' },
] as const;

const DEMO_LOGBOOKS: Record<string, { code: string; title: string; equipment?: string }> = {
  'PM-DPH': { code: 'PM-DPH-037', title: 'Determinación de pH en residuos' },
  'GM-BAN': { code: 'GM-BAN8-006', title: 'Verificación de la balanza EHS-BAN-008', equipment: 'EHS-BAN-008' },
  'LA-IQ': { code: 'LA-IQ-004', title: 'Inventario químico, laboratorio analítico' },
};

async function one<T = Record<string, unknown>>(c: Client, sql: string, params: unknown[]): Promise<T | undefined> {
  return (await c.query(sql, params)).rows[0] as T | undefined;
}

export async function seed(pool: Pool, timezone = 'America/Monterrey') {
  return withTx(pool, async (c) => {
    let org = (await one<{ id: string }>(c, `select id from organizations where name = 'Laboratorio Demo'`, []))?.id;
    if (!org) org = (await one<{ id: string }>(c, `insert into organizations (name, timezone) values ('Laboratorio Demo', $1) returning id`, [timezone]))!.id;

    const areaIds: Record<string, string> = {};
    for (const a of DEMO_AREAS) {
      const row = await one<{ id: string }>(c,
        `insert into areas (org_id, name, division) values ($1,$2,$3)
         on conflict (org_id, name) do update set division = excluded.division returning id`,
        [org, a.name, a.division]);
      areaIds[a.name] = row!.id;
    }

    const pin = await bcrypt.hash('1234', 10);
    const userIds: Record<string, string> = {};
    for (const u of DEMO_USERS) {
      const area = 'area' in u ? areaIds[u.area] : null;
      const division = 'division' in u ? u.division : null;
      const existing = await one<{ id: string }>(c, `select id from users where email = $1`, [u.email]);
      if (existing) {
        await c.query(`update users set name=$2, initials=$3, role=$4, title=$5, area_id=$6, division=$7 where id=$1`,
          [existing.id, u.name, u.initials, u.role, u.title, area, division]);
        userIds[u.email] = existing.id;
      } else {
        userIds[u.email] = (await one<{ id: string }>(c,
          `insert into users (org_id, name, initials, email, role, pin_hash, title, area_id, division)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
          [org, u.name, u.initials, u.email, u.role, pin, u.title, area, division]))!.id;
      }
    }

    for (const t of pilotTemplates) {
      let tpl = (await one<{ id: string }>(c, `select id from templates where org_id = $1 and code = $2 order by version desc limit 1`, [org, t.code]))?.id;
      if (!tpl) {
        tpl = (await one<{ id: string }>(c,
          `insert into templates (org_id, code, version, name, area, definition, approved_by, area_id, created_by)
           values ($1,$2,$3,$4,'Residuos',$5,$6,$7,$8) returning id`,
          [org, t.code, t.version, t.name, { ...t, area: 'Residuos' }, userIds['patricia@demo.lab'], areaIds.Residuos, userIds['carla@demo.lab']]))!.id;
      }
      const lb = DEMO_LOGBOOKS[t.code];
      const existing = await one<{ id: string }>(c, `select id from logbooks where org_id = $1 and code = $2`, [org, lb.code]);
      if (existing) {
        await c.query(`update logbooks set area_id = $2 where id = $1`, [existing.id, areaIds.Residuos]);
      } else {
        await c.query(
          `insert into logbooks (org_id, template_id, code, title, equipment, area_id, created_by) values ($1,$2,$3,$4,$5,$6,$7)`,
          [org, tpl, lb.code, lb.title, lb.equipment ?? null, areaIds.Residuos, userIds['carla@demo.lab']]);
      }
    }
    return org;
  });
}

// pathToFileURL hace que la comparación funcione también en Windows (C:\...).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = createPool();
  await migrate(pool);
  const org = await seed(pool);
  console.log(`Datos de demostración listos (laboratorio ${org}). Usuarios con PIN 1234:`);
  for (const u of DEMO_USERS) console.log(`  ${u.email.padEnd(20)} ${u.title}`);
  await pool.end();
}
