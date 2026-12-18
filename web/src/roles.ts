import type { Role } from '@bitacoras/core';

export const ROLE_LABEL: Record<Role, string> = {
  analista: 'Analista',
  gerente_area: 'Gerente de área',
  calidad: 'Calidad',
  jefe: 'Jefatura',
  calidad_documental: 'Calidad documental (ISO)',
  auditor: 'Auditor',
  admin: 'Administrador',
};

/** Mismas reglas que el servidor (server/src/access.ts); aquí solo deciden qué botones se muestran. */
export const CAPTURE_ROLES: Role[] = ['analista', 'gerente_area', 'calidad', 'jefe', 'calidad_documental'];
export const REVIEW_ROLES: Role[] = ['gerente_area', 'calidad', 'jefe', 'calidad_documental'];
export const TEMPLATE_AUTHOR_ROLES: Role[] = ['calidad', 'calidad_documental'];
export const LOGBOOK_OPEN_ROLES: Role[] = ['calidad', 'jefe', 'calidad_documental'];
export const SEAL_ROLES: Role[] = ['gerente_area', 'calidad', 'jefe', 'calidad_documental', 'admin'];
/** Quién entra a la sección de machotes. */
export const TEMPLATE_VIEW_ROLES: Role[] = ['calidad', 'jefe', 'calidad_documental', 'gerente_area', 'auditor', 'admin'];

export const can = (role: Role | undefined, list: Role[]) => !!role && list.includes(role);
