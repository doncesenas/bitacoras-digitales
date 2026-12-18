import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { pilotTemplates } from '@bitacoras/core';
import { createPool, migrate, withTx, type Pool } from './db.js';

/**
 * Datos de demostración del piloto (área de Residuos).
 * Usuarios de prueba con PIN 1234: ana@demo.lab (analista), sergio@demo.lab (supervisor),
 * carla@demo.lab (calidad), auditor@demo.lab (auditor).
 */
export async function seed(pool: Pool, timezone = 'America/Monterrey') {
  return withTx(pool, async (c) => {
    const existing = await c.query(`select id from organizations where name = 'Laboratorio Demo'`);
    if (existing.rowCount) return existing.rows[0].id as string;

    const org = (await c.query(`insert into organizations (name, timezone) values ('Laboratorio Demo', $1) returning id`, [timezone])).rows[0].id as string;
    const pin = await bcrypt.hash('1234', 10);
    const users = [
      ['Ana López', 'AL', 'ana@demo.lab', 'analista'],
      ['Luis Delgado', 'LD', 'luis@demo.lab', 'analista'],
      ['Sergio Ramírez', 'SR', 'sergio@demo.lab', 'supervisor'],
      ['Carla Treviño', 'CT', 'carla@demo.lab', 'calidad'],
      ['Auditor EMA', 'AE', 'auditor@demo.lab', 'auditor'],
    ];
    const ids: Record<string, string> = {};
    for (const [name, initials, email, role] of users) {
      ids[email] = (await c.query(
        `insert into users (org_id, name, initials, email, role, pin_hash) values ($1,$2,$3,$4,$5,$6) returning id`,
        [org, name, initials, email, role, pin],
      )).rows[0].id;
    }

    const logbooks: Record<string, { code: string; title: string; equipment?: string }> = {
      'PM-DPH': { code: 'PM-DPH-037', title: 'Determinación de pH en residuos' },
      'GM-BAN': { code: 'GM-BAN8-006', title: 'Verificación de la balanza EHS-BAN-008', equipment: 'EHS-BAN-008' },
      'LA-IQ': { code: 'LA-IQ-004', title: 'Inventario químico, laboratorio analítico' },
    };
    for (const t of pilotTemplates) {
      const tpl = (await c.query(
        `insert into templates (org_id, code, version, name, area, definition, approved_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [org, t.code, t.version, t.name, t.area, t, ids['carla@demo.lab']],
      )).rows[0].id;
      const lb = logbooks[t.code];
      await c.query(`insert into logbooks (org_id, template_id, code, title, equipment) values ($1,$2,$3,$4,$5)`,
        [org, tpl, lb.code, lb.title, lb.equipment ?? null]);
    }
    return org;
  });
}

// pathToFileURL hace que la comparación funcione también en Windows (C:\...).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = createPool();
  await migrate(pool);
  const org = await seed(pool);
  console.log(`Datos de demostración listos (laboratorio ${org}). Usuarios con PIN 1234: ana@demo.lab, sergio@demo.lab, carla@demo.lab, auditor@demo.lab`);
  await pool.end();
}
