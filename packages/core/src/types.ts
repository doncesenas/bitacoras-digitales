/**
 * Modelo de plantillas de bitácora.
 *
 * Una plantilla describe una bitácora completa: sus campos, tablas, cálculos,
 * criterios de aceptación y firmas. La app no tiene bitácoras programadas a mano:
 * todas se definen con este modelo y se versionan.
 */

export type FieldType = 'number' | 'text' | 'date' | 'select' | 'boolean' | 'ref';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  unit?: string;
  /** Decimales con que se muestra y redondea un número. */
  decimals?: number;
  required?: boolean;
  /** Opciones para `select`. */
  options?: string[];
  /** Rango físicamente posible; fuera de él la captura se rechaza (no es el criterio de aceptación). */
  min?: number;
  max?: number;
  /** Para `ref`: tipo de catálogo al que apunta (reactivo, equipo, muestra...). */
  refKind?: 'reactivo' | 'equipo' | 'muestra' | 'solucion';
  help?: string;
}

/**
 * Fórmula segura (sin eval). Se evalúa contra un ámbito de valores:
 * los campos capturados, las constantes de la fila y los cálculos previos.
 */
export type Formula =
  | { op: 'ref'; key: string }
  | { op: 'const'; value: number | string | boolean }
  | { op: 'avg' | 'sum' | 'min' | 'max'; args: Formula[] }
  | { op: 'add' | 'sub' | 'mul' | 'div'; args: [Formula, Formula] }
  | { op: 'abs' | 'not'; arg: Formula }
  | { op: 'round'; arg: Formula; decimals: number }
  | { op: 'lt' | 'lte' | 'gt' | 'gte' | 'eq'; args: [Formula, Formula] }
  | { op: 'between'; value: Formula; min: Formula; max: Formula }
  | { op: 'and' | 'or'; args: Formula[] }
  /** Verdadero si todas las filas de una tabla cumplen el cálculo `key` de fila. */
  | { op: 'allRows'; table: string; key: string }
  /** Verdadero si alguna fila de una tabla cumple el cálculo `key` de fila. */
  | { op: 'anyRow'; table: string; key: string };

export interface CalcDef {
  key: string;
  label: string;
  formula: Formula;
  unit?: string;
  decimals?: number;
  /** `criterion` se muestra como "Cumple SÍ/NO" y cuenta para el resultado del registro. */
  kind?: 'value' | 'criterion' | 'flag';
  help?: string;
}

/** Fila fija de una tabla (por ejemplo, cada pesa en la verificación de balanza). */
export interface FixedRow {
  id: string;
  label: string;
  constants: Record<string, number | string>;
}

export interface TableDef {
  key: string;
  title: string;
  /** Columnas constantes (de solo lectura) que vienen de `fixedRows`. */
  constantColumns?: { key: string; label: string; unit?: string; decimals?: number }[];
  columns: FieldDef[];
  /** Si existe, la tabla tiene exactamente estas filas. Si no, el analista agrega filas. */
  fixedRows?: FixedRow[];
  /** Cálculos por fila. */
  rowCalculations?: CalcDef[];
  minRows?: number;
}

export interface SectionDef {
  key: string;
  title: string;
  fields?: FieldDef[];
  table?: TableDef;
}

export type Role = 'analista' | 'gerente_area' | 'calidad' | 'jefe' | 'calidad_documental' | 'auditor' | 'admin';

export interface TemplateDef {
  /** Código base de la bitácora (el folio de cada libro se agrega al crear el libro). */
  code: string;
  version: number;
  name: string;
  area: string;
  department?: string;
  /** Normas o métodos a los que pertenece. */
  standards: string[];
  description?: string;
  sections: SectionDef[];
  calculations?: CalcDef[];
  /** Roles que deben firmar cada registro. */
  signatures: Role[];
  /** Notas para quien valida la plantilla (supuestos que hay que confirmar con el laboratorio). */
  validationNotes?: string[];
}

/** Valores capturados: campos sueltos + tablas (arreglo de filas). */
export type FieldValue = number | string | boolean | null;
export interface RecordData {
  fields: Record<string, FieldValue>;
  tables: Record<string, Array<{ rowId: string; values: Record<string, FieldValue> }>>;
}

export interface ComputedRow {
  rowId: string;
  values: Record<string, FieldValue>;
}

export interface ComputedResult {
  calculations: Record<string, FieldValue>;
  tables: Record<string, ComputedRow[]>;
  /** Verdadero si todos los criterios se cumplen; null si falta información. */
  complies: boolean | null;
  errors: ValidationIssue[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}
