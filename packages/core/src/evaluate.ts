import type {
  CalcDef,
  ComputedResult,
  ComputedRow,
  FieldDef,
  FieldValue,
  Formula,
  RecordData,
  TemplateDef,
  ValidationIssue,
} from './types.js';

type Scope = Record<string, FieldValue>;

/** Valor "faltante": cualquier cálculo que dependa de él da null. */
const MISSING = null;

function num(v: FieldValue): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function bool(v: FieldValue): boolean | null {
  if (typeof v === 'boolean') return v;
  return null;
}

export interface EvalContext {
  scope: Scope;
  /** Filas ya calculadas de cada tabla (para allRows / anyRow). */
  tables?: Record<string, ComputedRow[]>;
}

export function evaluate(f: Formula, ctx: EvalContext): FieldValue {
  const { scope } = ctx;
  switch (f.op) {
    case 'ref':
      return f.key in scope ? scope[f.key] ?? MISSING : MISSING;
    case 'const':
      return f.value;
    case 'avg':
    case 'sum':
    case 'min':
    case 'max': {
      const vals = f.args.map((a) => num(evaluate(a, ctx)));
      if (vals.some((v) => v === null) || vals.length === 0) return MISSING;
      const ns = vals as number[];
      if (f.op === 'sum') return ns.reduce((a, b) => a + b, 0);
      if (f.op === 'avg') return ns.reduce((a, b) => a + b, 0) / ns.length;
      if (f.op === 'min') return Math.min(...ns);
      return Math.max(...ns);
    }
    case 'add':
    case 'sub':
    case 'mul':
    case 'div': {
      const a = num(evaluate(f.args[0], ctx));
      const b = num(evaluate(f.args[1], ctx));
      if (a === null || b === null) return MISSING;
      if (f.op === 'add') return a + b;
      if (f.op === 'sub') return a - b;
      if (f.op === 'mul') return a * b;
      return b === 0 ? MISSING : a / b;
    }
    case 'abs': {
      const a = num(evaluate(f.arg, ctx));
      return a === null ? MISSING : Math.abs(a);
    }
    case 'not': {
      const a = bool(evaluate(f.arg, ctx));
      return a === null ? MISSING : !a;
    }
    case 'round': {
      const a = num(evaluate(f.arg, ctx));
      return a === null ? MISSING : roundTo(a, f.decimals);
    }
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte':
    case 'eq': {
      const a = num(evaluate(f.args[0], ctx));
      const b = num(evaluate(f.args[1], ctx));
      if (a === null || b === null) return MISSING;
      if (f.op === 'lt') return a < b;
      if (f.op === 'lte') return a <= b;
      if (f.op === 'gt') return a > b;
      if (f.op === 'gte') return a >= b;
      return a === b;
    }
    case 'between': {
      const v = num(evaluate(f.value, ctx));
      const lo = num(evaluate(f.min, ctx));
      const hi = num(evaluate(f.max, ctx));
      if (v === null || lo === null || hi === null) return MISSING;
      return v >= lo && v <= hi;
    }
    case 'and':
    case 'or': {
      const vals = f.args.map((a) => bool(evaluate(a, ctx)));
      if (f.op === 'and') {
        if (vals.some((v) => v === false)) return false;
        return vals.some((v) => v === null) ? MISSING : true;
      }
      if (vals.some((v) => v === true)) return true;
      return vals.some((v) => v === null) ? MISSING : false;
    }
    case 'allRows':
    case 'anyRow': {
      const rows = ctx.tables?.[f.table];
      if (!rows || rows.length === 0) return MISSING;
      const vals = rows.map((r) => bool(r.values[f.key] ?? null));
      if (f.op === 'allRows') {
        if (vals.some((v) => v === false)) return false;
        return vals.some((v) => v === null) ? MISSING : true;
      }
      if (vals.some((v) => v === true)) return true;
      return vals.some((v) => v === null) ? MISSING : false;
    }
  }
}

export function roundTo(n: number, decimals: number): number {
  const p = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * p) / p;
}

function finalize(calc: CalcDef, v: FieldValue): FieldValue {
  if (typeof v === 'number' && calc.decimals !== undefined) return roundTo(v, calc.decimals);
  return v;
}

function validateField(field: FieldDef, value: FieldValue, path: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const empty = value === null || value === undefined || value === '';
  if (empty) {
    if (field.required) issues.push({ path, message: `${field.label} es obligatorio` });
    return issues;
  }
  switch (field.type) {
    case 'number': {
      const n = num(value);
      if (n === null) {
        issues.push({ path, message: `${field.label} debe ser un número` });
        break;
      }
      if (field.min !== undefined && n < field.min)
        issues.push({ path, message: `${field.label} no puede ser menor que ${field.min}` });
      if (field.max !== undefined && n > field.max)
        issues.push({ path, message: `${field.label} no puede ser mayor que ${field.max}` });
      break;
    }
    case 'date':
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        issues.push({ path, message: `${field.label} debe tener formato AAAA-MM-DD` });
      break;
    case 'select':
      if (field.options && !field.options.includes(String(value)))
        issues.push({ path, message: `${field.label}: opción no válida` });
      break;
    case 'boolean':
      if (typeof value !== 'boolean') issues.push({ path, message: `${field.label} debe ser SÍ o NO` });
      break;
    default:
      break;
  }
  return issues;
}

/** Normaliza números capturados como texto ("6,86" → 6.86). */
function normalize(field: FieldDef, value: FieldValue): FieldValue {
  if (field.type === 'number') {
    const n = num(value);
    return n === null ? (value === '' ? null : value) : n;
  }
  return value ?? null;
}

/**
 * Calcula todos los valores derivados de un registro y valida la captura.
 * Es una función pura: la usa la app (para mostrar resultados mientras se captura)
 * y el servidor (para guardar el resultado oficial junto con los datos).
 */
export function computeRecord(template: TemplateDef, data: RecordData): ComputedResult {
  const errors: ValidationIssue[] = [];
  const scope: Scope = {};
  const tables: Record<string, ComputedRow[]> = {};

  for (const section of template.sections) {
    for (const field of section.fields ?? []) {
      const raw = data.fields?.[field.key] ?? null;
      errors.push(...validateField(field, raw, `fields.${field.key}`));
      scope[field.key] = normalize(field, raw);
    }

    const table = section.table;
    if (!table) continue;
    const captured = data.tables?.[table.key] ?? [];
    const rows: ComputedRow[] = [];

    const rowSpecs = table.fixedRows
      ? table.fixedRows.map((fr) => ({
          rowId: fr.id,
          constants: fr.constants as Record<string, FieldValue>,
          values: captured.find((c) => c.rowId === fr.id)?.values ?? {},
        }))
      : captured.map((c) => ({ rowId: c.rowId, constants: {} as Record<string, FieldValue>, values: c.values }));

    if (table.minRows && rowSpecs.length < table.minRows)
      errors.push({ path: `tables.${table.key}`, message: `${table.title}: se requieren al menos ${table.minRows} filas` });

    for (const spec of rowSpecs) {
      const rowScope: Scope = { ...scope, ...spec.constants };
      const out: Record<string, FieldValue> = { ...spec.constants };
      for (const col of table.columns) {
        const raw = spec.values[col.key] ?? null;
        errors.push(...validateField(col, raw, `tables.${table.key}.${spec.rowId}.${col.key}`));
        const v = normalize(col, raw);
        rowScope[col.key] = v;
        out[col.key] = v;
      }
      for (const calc of table.rowCalculations ?? []) {
        const v = finalize(calc, evaluate(calc.formula, { scope: rowScope }));
        rowScope[calc.key] = v;
        out[calc.key] = v;
      }
      rows.push({ rowId: spec.rowId, values: out });
    }
    tables[table.key] = rows;
  }

  const calculations: Record<string, FieldValue> = {};
  for (const calc of template.calculations ?? []) {
    const v = finalize(calc, evaluate(calc.formula, { scope, tables }));
    scope[calc.key] = v;
    calculations[calc.key] = v;
  }

  const criteria = (template.calculations ?? []).filter((c) => c.kind === 'criterion');
  let complies: boolean | null = null;
  if (criteria.length > 0) {
    const vals = criteria.map((c) => calculations[c.key]);
    if (vals.some((v) => v === false)) complies = false;
    else if (vals.every((v) => v === true)) complies = true;
  }

  return { calculations, tables, complies, errors };
}

/** Datos vacíos para empezar a capturar un registro nuevo. */
export function emptyRecord(template: TemplateDef): RecordData {
  const data: RecordData = { fields: {}, tables: {} };
  for (const s of template.sections) {
    for (const f of s.fields ?? []) data.fields[f.key] = null;
    if (s.table) {
      data.tables[s.table.key] = (s.table.fixedRows ?? []).map((r) => ({ rowId: r.id, values: {} }));
    }
  }
  return data;
}
