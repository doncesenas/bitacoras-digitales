import type { CalcDef, FieldDef, Formula, TemplateDef, ValidationIssue } from './types.js';

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,30}$/;
const FIELD_TYPES = new Set(['number', 'text', 'date', 'select', 'boolean', 'ref']);
const ROLES = new Set(['analista', 'gerente_area', 'calidad', 'jefe', 'calidad_documental', 'auditor', 'admin']);

/** Claves que usa una fórmula, y tablas de las que lee (allRows / anyRow). */
function formulaRefs(f: Formula, refs: string[] = [], tables: { table: string; key: string }[] = []) {
  switch (f.op) {
    case 'ref':
      refs.push(f.key);
      break;
    case 'const':
      break;
    case 'avg': case 'sum': case 'min': case 'max': case 'and': case 'or':
      f.args.forEach((a) => formulaRefs(a, refs, tables));
      break;
    case 'add': case 'sub': case 'mul': case 'div':
    case 'lt': case 'lte': case 'gt': case 'gte': case 'eq':
      f.args.forEach((a) => formulaRefs(a, refs, tables));
      break;
    case 'abs': case 'not': case 'round':
      formulaRefs(f.arg, refs, tables);
      break;
    case 'between':
      formulaRefs(f.value, refs, tables);
      formulaRefs(f.min, refs, tables);
      formulaRefs(f.max, refs, tables);
      break;
    case 'allRows': case 'anyRow':
      tables.push({ table: f.table, key: f.key });
      break;
    default:
      refs.push(`<operación desconocida ${(f as { op: string }).op}>`);
  }
  return { refs, tables };
}

function checkField(f: FieldDef, path: string, issues: ValidationIssue[]) {
  if (!f.label?.trim()) issues.push({ path, message: 'Falta el nombre del campo' });
  if (!KEY_RE.test(f.key ?? '')) issues.push({ path, message: `Clave no válida "${f.key}" (letras y números, sin espacios)` });
  if (!FIELD_TYPES.has(f.type)) issues.push({ path, message: `Tipo de campo no válido: ${f.type}` });
  if (f.type === 'select' && !(f.options && f.options.length > 0))
    issues.push({ path, message: `${f.label}: una lista necesita al menos una opción` });
  if (f.min !== undefined && f.max !== undefined && f.min > f.max)
    issues.push({ path, message: `${f.label}: el mínimo es mayor que el máximo` });
  if (f.decimals !== undefined && (f.decimals < 0 || f.decimals > 8 || !Number.isInteger(f.decimals)))
    issues.push({ path, message: `${f.label}: decimales entre 0 y 8` });
}

function checkCalcs(
  calcs: CalcDef[] | undefined,
  scope: Set<string>,
  pathBase: string,
  issues: ValidationIssue[],
  tableRowCalcs?: Map<string, Set<string>>,
) {
  for (const [i, c] of (calcs ?? []).entries()) {
    const path = `${pathBase}.${i}`;
    if (!c.label?.trim()) issues.push({ path, message: 'Falta el nombre del cálculo' });
    if (!KEY_RE.test(c.key ?? '')) issues.push({ path, message: `Clave no válida "${c.key}"` });
    if (scope.has(c.key)) issues.push({ path, message: `La clave "${c.key}" está repetida` });
    const { refs, tables } = formulaRefs(c.formula);
    for (const r of refs) if (!scope.has(r)) issues.push({ path, message: `${c.label}: usa "${r}", que no existe antes de este cálculo` });
    for (const t of tables) {
      const rowCalcs = tableRowCalcs?.get(t.table);
      if (!rowCalcs) issues.push({ path, message: `${c.label}: la tabla "${t.table}" no existe` });
      else if (!rowCalcs.has(t.key)) issues.push({ path, message: `${c.label}: la tabla "${t.table}" no tiene el cálculo "${t.key}"` });
    }
    scope.add(c.key);
  }
}

/**
 * Revisa que un machote esté completo y que sus cálculos solo usen campos que existen.
 * Se usa en el editor (para avisar mientras se diseña) y en el servidor (antes de guardar o aprobar).
 */
export function validateTemplate(t: TemplateDef): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!CODE_RE.test(t.code ?? '')) issues.push({ path: 'code', message: 'Código no válido (mayúsculas, números y guiones, p. ej. PM-DPH)' });
  if (!t.name?.trim()) issues.push({ path: 'name', message: 'Falta el nombre de la bitácora' });
  if (!Array.isArray(t.sections) || t.sections.length === 0) issues.push({ path: 'sections', message: 'Agrega al menos una sección' });
  for (const r of t.signatures ?? []) if (!ROLES.has(r)) issues.push({ path: 'signatures', message: `Rol de firma no válido: ${r}` });

  const scope = new Set<string>();
  const tableRowCalcs = new Map<string, Set<string>>();
  const sectionKeys = new Set<string>();

  for (const [si, s] of (t.sections ?? []).entries()) {
    const sp = `sections.${si}`;
    if (!s.title?.trim()) issues.push({ path: sp, message: `Sección ${si + 1}: falta el título` });
    if (sectionKeys.has(s.key)) issues.push({ path: sp, message: `Sección "${s.title}": clave repetida` });
    sectionKeys.add(s.key);
    if (!s.fields?.length && !s.table) issues.push({ path: sp, message: `Sección "${s.title}": no tiene campos ni tabla` });

    for (const [fi, f] of (s.fields ?? []).entries()) {
      checkField(f, `${sp}.fields.${fi}`, issues);
      if (scope.has(f.key)) issues.push({ path: `${sp}.fields.${fi}`, message: `La clave "${f.key}" está repetida` });
      scope.add(f.key);
    }

    const tb = s.table;
    if (!tb) continue;
    const tp = `${sp}.table`;
    if (!KEY_RE.test(tb.key ?? '')) issues.push({ path: tp, message: `Clave de tabla no válida "${tb.key}"` });
    if (tableRowCalcs.has(tb.key)) issues.push({ path: tp, message: `La tabla "${tb.key}" está repetida` });
    if (!tb.columns?.length) issues.push({ path: tp, message: `Tabla "${tb.title}": agrega al menos una columna` });

    const rowScope = new Set(scope);
    for (const c of tb.constantColumns ?? []) {
      if (!KEY_RE.test(c.key)) issues.push({ path: tp, message: `Columna fija con clave no válida "${c.key}"` });
      rowScope.add(c.key);
    }
    for (const [ci, c] of (tb.columns ?? []).entries()) {
      checkField(c, `${tp}.columns.${ci}`, issues);
      if (rowScope.has(c.key)) issues.push({ path: `${tp}.columns.${ci}`, message: `La clave "${c.key}" está repetida` });
      rowScope.add(c.key);
    }
    if (tb.fixedRows) {
      if (tb.fixedRows.length === 0) issues.push({ path: tp, message: `Tabla "${tb.title}": las filas fijas están vacías` });
      const ids = new Set<string>();
      for (const r of tb.fixedRows) {
        if (!r.id || ids.has(r.id)) issues.push({ path: tp, message: `Tabla "${tb.title}": fila fija con id vacío o repetido` });
        ids.add(r.id);
        for (const c of tb.constantColumns ?? [])
          if (r.constants?.[c.key] === undefined || r.constants[c.key] === '')
            issues.push({ path: tp, message: `Tabla "${tb.title}", fila "${r.label}": falta ${c.label}` });
      }
    }
    checkCalcs(tb.rowCalculations, rowScope, `${tp}.rowCalculations`, issues);
    tableRowCalcs.set(tb.key, new Set((tb.rowCalculations ?? []).map((c) => c.key)));
  }

  checkCalcs(t.calculations, scope, 'calculations', issues, tableRowCalcs);
  return issues;
}

/** Convierte un texto ("Lectura del estándar 1") en una clave ("lecturaDelEstandar1"). */
export function toKey(label: string): string {
  const words = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const key = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  const safe = /^[a-zA-Z]/.test(key) ? key : `c${key}`;
  return safe.slice(0, 40) || 'campo';
}
