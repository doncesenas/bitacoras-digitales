import type { Client, Pool } from './db.js';

export type RoleName = 'analista' | 'gerente_area' | 'calidad' | 'jefe' | 'calidad_documental' | 'auditor' | 'admin';
export type Division = 'laboratorio' | 'muestreo';

export interface Actor {
  id: string;
  org: string;
  role: RoleName;
  name: string;
  initials: string;
  areaId: string | null;
  division: Division | null;
}

/** Quién captura, corrige y solicita enmiendas. */
export const CAPTURE_ROLES: RoleName[] = ['analista', 'gerente_area', 'calidad', 'jefe', 'calidad_documental'];
/** Quién firma revisiones y aprueba enmiendas. */
export const REVIEW_ROLES: RoleName[] = ['gerente_area', 'calidad', 'jefe', 'calidad_documental'];
/** Quién crea y edita machotes. */
export const TEMPLATE_AUTHOR_ROLES: RoleName[] = ['calidad', 'calidad_documental'];
/** Quién abre libros de bitácora nuevos a partir de un machote vigente. */
export const LOGBOOK_OPEN_ROLES: RoleName[] = ['calidad', 'jefe', 'calidad_documental'];
/** Quién sella días terminados a mano. */
export const SEAL_ROLES: RoleName[] = ['gerente_area', 'calidad', 'jefe', 'calidad_documental', 'admin'];

export async function loadActor(db: Pool | Client, userId: string): Promise<Actor | null> {
  const u = (await db.query(
    `select id, org_id, role, name, initials, area_id, division from users where id = $1 and active`,
    [userId],
  )).rows[0];
  if (!u) return null;
  return { id: u.id, org: u.org_id, role: u.role, name: u.name, initials: u.initials, areaId: u.area_id, division: u.division };
}

/**
 * Áreas que el usuario puede ver:
 *  - analista y gerente de área: solo su área
 *  - calidad y jefatura: todas las áreas de su giro (laboratorio o muestreo)
 *  - calidad documental, auditor y admin: todas
 */
export async function visibleAreaIds(db: Pool | Client, a: Actor): Promise<string[]> {
  if (a.role === 'analista' || a.role === 'gerente_area') return a.areaId ? [a.areaId] : [];
  if (a.role === 'calidad' || a.role === 'jefe') {
    if (!a.division) return [];
    return (await db.query('select id from areas where org_id = $1 and division = $2', [a.org, a.division])).rows.map((r) => r.id);
  }
  return (await db.query('select id from areas where org_id = $1', [a.org])).rows.map((r) => r.id);
}

export async function canSeeArea(db: Pool | Client, a: Actor, areaId: string) {
  return (await visibleAreaIds(db, a)).includes(areaId);
}
