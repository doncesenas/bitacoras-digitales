/**
 * Editor visual de machotes. Calidad arma la bitácora con secciones, campos, tablas y cálculos
 * sin escribir código; las fórmulas comunes se eligen de una lista y las raras se escriben en JSON.
 */
import {
  toKey,
  type CalcDef,
  type FieldDef,
  type FieldType,
  type FixedRow,
  type Formula,
  type Role,
  type SectionDef,
  type TableDef,
  type TemplateDef,
} from '@bitacoras/core';
import { useEffect, useState } from 'react';
import { ROLE_LABEL } from '../roles';

const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: 'number', label: 'Número' },
  { value: 'text', label: 'Texto' },
  { value: 'date', label: 'Fecha' },
  { value: 'select', label: 'Lista de opciones' },
  { value: 'boolean', label: 'SÍ / NO' },
  { value: 'ref', label: 'Clave de equipo, reactivo o muestra' },
];

const SIGN_ROLES: Role[] = ['analista', 'gerente_area', 'calidad', 'jefe'];

const shortId = () => Math.random().toString(36).slice(2, 8);

/** Devuelve una copia del arreglo con el elemento i movido una posición. */
function move<T>(arr: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= arr.length) return arr;
  const out = [...arr];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Si la clave seguía la etiqueta anterior, la actualiza con la nueva. */
function relabel<T extends { key: string; label: string }>(item: T, label: string): T {
  const auto = !item.key || item.key === toKey(item.label);
  return { ...item, label, key: auto ? toKey(label) : item.key };
}

const num = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')));
const numStr = (n: number | undefined) => (n === undefined || Number.isNaN(n) ? '' : String(n));

const splitList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Lista separada por comas que se puede escribir con calma (no se reacomoda mientras se teclea). */
function ListInput({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState(value.join(', '));
  useEffect(() => {
    if (JSON.stringify(splitList(text)) !== JSON.stringify(value)) setText(value.join(', '));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input className="input" value={text} placeholder={placeholder}
      onChange={(e) => { setText(e.target.value); onChange(splitList(e.target.value)); }} />
  );
}

function ItemTools({ onUp, onDown, onRemove, label }: { onUp: () => void; onDown: () => void; onRemove: () => void; label: string }) {
  return (
    <span className="item-tools">
      <button type="button" className="icon" aria-label={`Subir ${label}`} onClick={onUp}>↑</button>
      <button type="button" className="icon" aria-label={`Bajar ${label}`} onClick={onDown}>↓</button>
      <button type="button" className="icon danger" aria-label={`Quitar ${label}`} onClick={onRemove}>×</button>
    </span>
  );
}

// ------------------------------------------------------------------ campos

function FieldEditor({ field, onChange, tools }: { field: FieldDef; onChange: (f: FieldDef) => void; tools: React.ReactNode }) {
  const [more, setMore] = useState(false);
  const set = (patch: Partial<FieldDef>) => onChange({ ...field, ...patch });
  return (
    <div className="ed-item">
      <div className="ed-row">
        <label className="field grow">
          <span className="label">Nombre del campo</span>
          <input className="input" value={field.label} onChange={(e) => onChange(relabel(field, e.target.value))} placeholder="Ej. Lectura 1" />
        </label>
        <label className="field">
          <span className="label">Tipo</span>
          <select className="input" value={field.type} onChange={(e) => set({ type: e.target.value as FieldType })}>
            {FIELD_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        {field.type === 'number' && (
          <>
            <label className="field small">
              <span className="label">Unidad</span>
              <input className="input" value={field.unit ?? ''} onChange={(e) => set({ unit: e.target.value || undefined })} placeholder="°C" />
            </label>
            <label className="field tiny">
              <span className="label">Decimales</span>
              <input className="input" inputMode="numeric" value={numStr(field.decimals)} onChange={(e) => set({ decimals: num(e.target.value) })} />
            </label>
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={!!field.required} onChange={(e) => set({ required: e.target.checked || undefined })} /> Obligatorio
        </label>
        {tools}
      </div>
      {field.type === 'select' && (
        <label className="field">
          <span className="label">Opciones (separadas por coma)</span>
          <ListInput value={field.options ?? []} onChange={(options) => set({ options })} placeholder="Ej. Conforme, No conforme" />
        </label>
      )}
      <button type="button" className="link small" onClick={() => setMore(!more)}>{more ? 'Menos opciones' : 'Más opciones'}</button>
      {more && (
        <div className="ed-row">
          {field.type === 'number' && (
            <>
              <label className="field tiny">
                <span className="label">Mínimo posible</span>
                <input className="input" inputMode="decimal" value={numStr(field.min)} onChange={(e) => set({ min: num(e.target.value) })} />
              </label>
              <label className="field tiny">
                <span className="label">Máximo posible</span>
                <input className="input" inputMode="decimal" value={numStr(field.max)} onChange={(e) => set({ max: num(e.target.value) })} />
              </label>
            </>
          )}
          {field.type === 'ref' && (
            <label className="field">
              <span className="label">Catálogo</span>
              <select className="input" value={field.refKind ?? ''} onChange={(e) => set({ refKind: (e.target.value || undefined) as FieldDef['refKind'] })}>
                <option value="">—</option>
                <option value="equipo">Equipo</option>
                <option value="reactivo">Reactivo</option>
                <option value="solucion">Solución</option>
                <option value="muestra">Muestra</option>
              </select>
            </label>
          )}
          <label className="field grow">
            <span className="label">Ayuda para el analista</span>
            <input className="input" value={field.help ?? ''} onChange={(e) => set({ help: e.target.value || undefined })} />
          </label>
          <label className="field small">
            <span className="label">Clave interna</span>
            <input className="input mono" value={field.key} onChange={(e) => set({ key: e.target.value.trim() })} />
          </label>
        </div>
      )}
      {field.type === 'number' && (field.min !== undefined || field.max !== undefined) && !more && (
        <small className="muted">Rango posible: {numStr(field.min) || '−∞'} a {numStr(field.max) || '∞'} (no es el criterio de aceptación)</small>
      )}
    </div>
  );
}

function FieldList({ fields, onChange, addLabel }: { fields: FieldDef[]; onChange: (f: FieldDef[]) => void; addLabel: string }) {
  return (
    <div className="ed-list">
      {fields.map((f, i) => (
        <FieldEditor
          key={i}
          field={f}
          onChange={(nf) => onChange(fields.map((x, j) => (j === i ? nf : x)))}
          tools={
            <ItemTools
              label={f.label || 'campo'}
              onUp={() => onChange(move(fields, i, -1))}
              onDown={() => onChange(move(fields, i, 1))}
              onRemove={() => onChange(fields.filter((_, j) => j !== i))}
            />
          }
        />
      ))}
      <button type="button" className="secondary small" onClick={() => onChange([...fields, { key: '', label: '', type: 'number' }])}>
        + {addLabel}
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ fórmulas

interface ScopeKey {
  key: string;
  label: string;
}

type Operand = { kind: 'ref'; key: string } | { kind: 'const'; value: string };

type Preset =
  | { type: 'avg'; keys: string[] }
  | { type: 'absdiff'; a: Operand; b: Operand }
  | { type: 'sub'; a: Operand; b: Operand }
  | { type: 'between'; a: Operand; min: Operand; max: Operand }
  | { type: 'lte'; a: Operand; b: Operand }
  | { type: 'gte'; a: Operand; b: Operand }
  | { type: 'and'; keys: string[] }
  | { type: 'allRows'; table: string; key: string }
  | { type: 'json'; text: string };

const PRESETS: { type: Preset['type']; label: string }[] = [
  { type: 'avg', label: 'Promedio de varios campos' },
  { type: 'absdiff', label: 'Diferencia absoluta |A − B|' },
  { type: 'sub', label: 'Resta A − B' },
  { type: 'between', label: 'A está entre un mínimo y un máximo' },
  { type: 'lte', label: 'A es menor o igual que B' },
  { type: 'gte', label: 'A es mayor o igual que B' },
  { type: 'and', label: 'Se cumplen todos estos criterios' },
  { type: 'allRows', label: 'Todas las filas de una tabla cumplen' },
  { type: 'json', label: 'Avanzado (fórmula en JSON)' },
];

const toOperand = (f: Formula): Operand | null =>
  f.op === 'ref' ? { kind: 'ref', key: f.key } : f.op === 'const' && typeof f.value === 'number' ? { kind: 'const', value: String(f.value) } : null;
const fromOperand = (o: Operand): Formula =>
  o.kind === 'ref' ? { op: 'ref', key: o.key } : { op: 'const', value: Number(o.value.replace(',', '.')) };
const refKeys = (args: Formula[]) => (args.every((a) => a.op === 'ref') ? args.map((a) => (a as { key: string }).key) : null);

/** Reconoce si una fórmula es una de las opciones del editor; si no, se edita como JSON. */
function detect(f: Formula | undefined): Preset {
  const json: Preset = { type: 'json', text: JSON.stringify(f ?? { op: 'const', value: 0 }, null, 1) };
  if (!f) return { type: 'avg', keys: [] };
  if (f.op === 'avg' || f.op === 'and') {
    const keys = refKeys(f.args);
    return keys ? { type: f.op, keys } : json;
  }
  if (f.op === 'abs' && f.arg.op === 'sub') {
    const [a, b] = f.arg.args.map(toOperand);
    return a && b ? { type: 'absdiff', a, b } : json;
  }
  if (f.op === 'sub' || f.op === 'lte' || f.op === 'gte') {
    const [a, b] = f.args.map(toOperand);
    return a && b ? { type: f.op, a, b } : json;
  }
  if (f.op === 'between') {
    const [a, min, max] = [f.value, f.min, f.max].map(toOperand);
    return a && min && max ? { type: 'between', a, min, max } : json;
  }
  if (f.op === 'allRows') return { type: 'allRows', table: f.table, key: f.key };
  return json;
}

function build(p: Preset): Formula | null {
  switch (p.type) {
    case 'avg':
    case 'and':
      return { op: p.type, args: p.keys.map((key) => ({ op: 'ref', key })) };
    case 'absdiff':
      return { op: 'abs', arg: { op: 'sub', args: [fromOperand(p.a), fromOperand(p.b)] } };
    case 'sub':
    case 'lte':
    case 'gte':
      return { op: p.type, args: [fromOperand(p.a), fromOperand(p.b)] };
    case 'between':
      return { op: 'between', value: fromOperand(p.a), min: fromOperand(p.min), max: fromOperand(p.max) };
    case 'allRows':
      return { op: 'allRows', table: p.table, key: p.key };
    case 'json':
      try {
        return JSON.parse(p.text) as Formula;
      } catch {
        return null;
      }
  }
}

function blank(type: Preset['type'], scope: ScopeKey[], tables: TableCalcs[]): Preset {
  const first: Operand = { kind: 'ref', key: scope[0]?.key ?? '' };
  const zero: Operand = { kind: 'const', value: '0' };
  switch (type) {
    case 'avg':
    case 'and':
      return { type, keys: [] };
    case 'absdiff':
    case 'sub':
    case 'lte':
    case 'gte':
      return { type, a: first, b: zero };
    case 'between':
      return { type, a: first, min: zero, max: zero };
    case 'allRows':
      return { type, table: tables[0]?.table ?? '', key: tables[0]?.calcs[0]?.key ?? '' };
    case 'json':
      return { type, text: '{ "op": "const", "value": 0 }' };
  }
}

function OperandInput({ value, scope, onChange, label }: { value: Operand; scope: ScopeKey[]; onChange: (o: Operand) => void; label: string }) {
  return (
    <span className="operand">
      <select
        className="input"
        aria-label={label}
        value={value.kind === 'const' ? '__const' : value.key}
        onChange={(e) => onChange(e.target.value === '__const' ? { kind: 'const', value: '0' } : { kind: 'ref', key: e.target.value })}
      >
        {value.kind === 'ref' && !scope.some((s) => s.key === value.key) && <option value={value.key}>{value.key || 'Elegir…'} (no existe)</option>}
        {scope.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        <option value="__const">Número fijo…</option>
      </select>
      {value.kind === 'const' && (
        <input className="input tiny" inputMode="decimal" aria-label={`${label} (número)`} value={value.value}
          onChange={(e) => onChange({ kind: 'const', value: e.target.value })} />
      )}
    </span>
  );
}

function KeyChecks({ keys, scope, onChange }: { keys: string[]; scope: ScopeKey[]; onChange: (k: string[]) => void }) {
  if (scope.length === 0) return <span className="muted">Primero agrega campos o cálculos.</span>;
  return (
    <span className="key-checks">
      {scope.map((s) => (
        <label key={s.key} className="check">
          <input type="checkbox" checked={keys.includes(s.key)}
            onChange={(e) => onChange(e.target.checked ? [...keys, s.key] : keys.filter((k) => k !== s.key))} />
          {s.label}
        </label>
      ))}
    </span>
  );
}

interface TableCalcs {
  table: string;
  title: string;
  calcs: ScopeKey[];
}

function FormulaEditor({ formula, scope, tables, onChange }: {
  formula: Formula;
  scope: ScopeKey[];
  tables: TableCalcs[];
  onChange: (f: Formula) => void;
}) {
  const [p, setP] = useState<Preset>(() => detect(formula));
  const [jsonError, setJsonError] = useState<string | null>(null);
  // Si la fórmula cambia desde fuera (p. ej. al deshacer), se vuelve a reconocer.
  useEffect(() => {
    const built = build(p);
    if (built && JSON.stringify(built) !== JSON.stringify(formula)) setP(detect(formula));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formula]);

  const update = (np: Preset) => {
    setP(np);
    const f = build(np);
    if (f) {
      setJsonError(null);
      onChange(f);
    } else setJsonError('El JSON no es válido');
  };
  const set = (patch: Record<string, unknown>) => update({ ...p, ...patch } as Preset);

  return (
    <div className="formula">
      <select className="input" aria-label="Tipo de cálculo" value={p.type} onChange={(e) => update(blank(e.target.value as Preset['type'], scope, tables))}>
        {PRESETS.map((x) => <option key={x.type} value={x.type}>{x.label}</option>)}
      </select>
      <div className="formula-body">
        {(p.type === 'avg' || p.type === 'and') && <KeyChecks keys={p.keys} scope={scope} onChange={(keys) => set({ keys })} />}
        {(p.type === 'absdiff' || p.type === 'sub' || p.type === 'lte' || p.type === 'gte') && (
          <>
            {p.type === 'absdiff' && <span>|</span>}
            <OperandInput label="A" value={p.a} scope={scope} onChange={(a) => set({ a })} />
            <span className="op">{{ absdiff: '−', sub: '−', lte: '≤', gte: '≥' }[p.type]}</span>
            <OperandInput label="B" value={p.b} scope={scope} onChange={(b) => set({ b })} />
            {p.type === 'absdiff' && <span>|</span>}
          </>
        )}
        {p.type === 'between' && (
          <>
            <OperandInput label="Valor" value={p.a} scope={scope} onChange={(a) => set({ a })} />
            <span className="op">entre</span>
            <OperandInput label="Mínimo" value={p.min} scope={scope} onChange={(min) => set({ min })} />
            <span className="op">y</span>
            <OperandInput label="Máximo" value={p.max} scope={scope} onChange={(max) => set({ max })} />
          </>
        )}
        {p.type === 'allRows' && (
          tables.length === 0 ? <span className="muted">Primero agrega una tabla con un criterio por fila.</span> : (
            <>
              <select className="input" aria-label="Tabla" value={p.table}
                onChange={(e) => set({ table: e.target.value, key: tables.find((t) => t.table === e.target.value)?.calcs[0]?.key ?? '' })}>
                {tables.map((t) => <option key={t.table} value={t.table}>{t.title}</option>)}
              </select>
              <span className="op">cumplen</span>
              <select className="input" aria-label="Criterio de fila" value={p.key} onChange={(e) => set({ key: e.target.value })}>
                {(tables.find((t) => t.table === p.table)?.calcs ?? []).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </>
          )
        )}
        {p.type === 'json' && (
          <textarea className="input mono" rows={4} aria-label="Fórmula en JSON" value={p.text}
            onChange={(e) => update({ type: 'json', text: e.target.value })} />
        )}
      </div>
      {jsonError && <small className="error">{jsonError}</small>}
    </div>
  );
}

function CalcList({ calcs, baseScope, tables, onChange, addLabel }: {
  calcs: CalcDef[];
  baseScope: ScopeKey[];
  tables: TableCalcs[];
  onChange: (c: CalcDef[]) => void;
  addLabel: string;
}) {
  return (
    <div className="ed-list">
      {calcs.map((c, i) => {
        const scope = [...baseScope, ...calcs.slice(0, i).map((x) => ({ key: x.key, label: x.label || x.key }))];
        const set = (patch: Partial<CalcDef>) => onChange(calcs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        return (
          <div key={i} className="ed-item calc-item">
            <div className="ed-row">
              <label className="field grow">
                <span className="label">Nombre del cálculo</span>
                <input className="input" value={c.label} onChange={(e) => onChange(calcs.map((x, j) => (j === i ? relabel(x, e.target.value) : x)))}
                  placeholder="Ej. Promedio de lecturas" />
              </label>
              <label className="field">
                <span className="label">Se muestra como</span>
                <select className="input" value={c.kind ?? 'value'} onChange={(e) => set({ kind: e.target.value as CalcDef['kind'] })}>
                  <option value="value">Valor calculado</option>
                  <option value="criterion">Criterio: Cumple / No cumple</option>
                  <option value="flag">Aviso SÍ / NO (no afecta el resultado)</option>
                </select>
              </label>
              {(c.kind ?? 'value') === 'value' && (
                <>
                  <label className="field small">
                    <span className="label">Unidad</span>
                    <input className="input" value={c.unit ?? ''} onChange={(e) => set({ unit: e.target.value || undefined })} />
                  </label>
                  <label className="field tiny">
                    <span className="label">Decimales</span>
                    <input className="input" inputMode="numeric" value={numStr(c.decimals)} onChange={(e) => set({ decimals: num(e.target.value) })} />
                  </label>
                </>
              )}
              <ItemTools
                label={c.label || 'cálculo'}
                onUp={() => onChange(move(calcs, i, -1))}
                onDown={() => onChange(move(calcs, i, 1))}
                onRemove={() => onChange(calcs.filter((_, j) => j !== i))}
              />
            </div>
            <FormulaEditor formula={c.formula} scope={scope} tables={tables} onChange={(formula) => set({ formula })} />
          </div>
        );
      })}
      <button type="button" className="secondary small"
        onClick={() => onChange([...calcs, { key: '', label: '', kind: 'value', formula: { op: 'avg', args: [] } }])}>
        + {addLabel}
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ tablas

function TableDefEditor({ table, recordScope, onChange, onRemove }: {
  table: TableDef;
  recordScope: ScopeKey[];
  onChange: (t: TableDef) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<TableDef>) => onChange({ ...table, ...patch });
  const consts = table.constantColumns ?? [];
  const fixed = !!table.fixedRows;
  const rowScope: ScopeKey[] = [
    ...recordScope,
    ...consts.map((c) => ({ key: c.key, label: c.label || c.key })),
    ...table.columns.map((c) => ({ key: c.key, label: c.label || c.key })),
  ];

  const setRow = (i: number, r: FixedRow) => set({ fixedRows: table.fixedRows!.map((x, j) => (j === i ? r : x)) });

  return (
    <div className="ed-table">
      <div className="ed-row">
        <label className="field grow">
          <span className="label">Título de la tabla</span>
          <input className="input" value={table.title} onChange={(e) => {
            const auto = !table.key || table.key === toKey(table.title);
            set({ title: e.target.value, key: auto ? toKey(e.target.value) : table.key });
          }} placeholder="Ej. Muestras" />
        </label>
        <label className="check">
          <input type="checkbox" checked={fixed} onChange={(e) =>
            set(e.target.checked
              ? { fixedRows: [{ id: shortId(), label: '', constants: {} }], constantColumns: consts }
              : { fixedRows: undefined, constantColumns: undefined })} />
          Filas fijas (p. ej. una por pesa o punto de calibración)
        </label>
        <button type="button" className="link danger" onClick={onRemove}>Quitar tabla</button>
      </div>

      {fixed && (
        <div className="ed-sub">
          <h4>Valores fijos de cada fila</h4>
          <p className="muted small">Columnas de solo lectura que el analista ve en cada fila (p. ej. valor nominal y tolerancia de la pesa).</p>
          {consts.map((c, i) => (
            <div key={i} className="ed-row">
              <label className="field grow">
                <span className="label">Columna fija</span>
                <input className="input" value={c.label} onChange={(e) => set({ constantColumns: consts.map((x, j) => (j === i ? relabel(x, e.target.value) : x)) })} />
              </label>
              <label className="field small">
                <span className="label">Unidad</span>
                <input className="input" value={c.unit ?? ''} onChange={(e) => set({ constantColumns: consts.map((x, j) => (j === i ? { ...x, unit: e.target.value || undefined } : x)) })} />
              </label>
              <label className="field tiny">
                <span className="label">Decimales</span>
                <input className="input" inputMode="numeric" value={numStr(c.decimals)}
                  onChange={(e) => set({ constantColumns: consts.map((x, j) => (j === i ? { ...x, decimals: num(e.target.value) } : x)) })} />
              </label>
              <button type="button" className="icon danger" aria-label="Quitar columna fija" onClick={() => set({ constantColumns: consts.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button type="button" className="secondary small" onClick={() => set({ constantColumns: [...consts, { key: '', label: '' }] })}>+ Columna fija</button>

          <div className="table-wrap">
            <table className="grid">
              <thead>
                <tr><th>Nombre de la fila</th>{consts.map((c, i) => <th key={i}>{c.label || '—'}</th>)}<th /></tr>
              </thead>
              <tbody>
                {table.fixedRows!.map((r, i) => (
                  <tr key={r.id}>
                    <td><input className="input" aria-label="Nombre de la fila" value={r.label} onChange={(e) => setRow(i, { ...r, label: e.target.value })} placeholder="Ej. 1 g" /></td>
                    {consts.map((c) => (
                      <td key={c.key}>
                        <input className="input" aria-label={c.label} value={String(r.constants[c.key] ?? '')}
                          onChange={(e) => {
                            const v = e.target.value;
                            const n = Number(v.replace(',', '.'));
                            setRow(i, { ...r, constants: { ...r.constants, [c.key]: v !== '' && Number.isFinite(n) ? n : v } });
                          }} />
                      </td>
                    ))}
                    <td><button type="button" className="icon danger" aria-label="Quitar fila" onClick={() => set({ fixedRows: table.fixedRows!.filter((_, j) => j !== i) })}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="secondary small" onClick={() => set({ fixedRows: [...table.fixedRows!, { id: shortId(), label: '', constants: {} }] })}>+ Fila</button>
        </div>
      )}

      <div className="ed-sub">
        <h4>Columnas que captura el analista</h4>
        <FieldList fields={table.columns} onChange={(columns) => set({ columns })} addLabel="Columna" />
      </div>
      {!fixed && (
        <label className="field tiny">
          <span className="label">Filas mínimas</span>
          <input className="input" inputMode="numeric" value={numStr(table.minRows)} onChange={(e) => set({ minRows: num(e.target.value) })} />
        </label>
      )}
      <div className="ed-sub">
        <h4>Cálculos por fila</h4>
        <CalcList calcs={table.rowCalculations ?? []} baseScope={rowScope} tables={[]} addLabel="Cálculo por fila"
          onChange={(rowCalculations) => set({ rowCalculations })} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ machote completo

function scopeOf(sections: SectionDef[], upto: number): ScopeKey[] {
  return sections.slice(0, upto + 1).flatMap((s) => (s.fields ?? []).map((f) => ({ key: f.key, label: f.label || f.key })));
}

export function TemplateEditor({ value, onChange, codeLocked }: { value: TemplateDef; onChange: (t: TemplateDef) => void; codeLocked: boolean }) {
  const t = value;
  const set = (patch: Partial<TemplateDef>) => onChange({ ...t, ...patch });
  const setSection = (i: number, s: SectionDef) => set({ sections: t.sections.map((x, j) => (j === i ? s : x)) });
  const tables: TableCalcs[] = t.sections
    .filter((s) => s.table)
    .map((s) => ({
      table: s.table!.key,
      title: s.table!.title || s.table!.key,
      calcs: (s.table!.rowCalculations ?? []).filter((c) => c.kind === 'criterion' || c.kind === 'flag').map((c) => ({ key: c.key, label: c.label || c.key })),
    }));

  return (
    <div className="template-editor">
      <section className="card">
        <h3>Encabezado</h3>
        <div className="ed-row">
          <label className="field small">
            <span className="label">Código del machote</span>
            <input className="input mono" value={t.code} disabled={codeLocked}
              onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} placeholder="PM-DPH" />
          </label>
          <label className="field grow">
            <span className="label">Nombre de la bitácora</span>
            <input className="input" value={t.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
        </div>
        {codeLocked && <small className="muted">El código no cambia entre versiones del mismo machote.</small>}
        <div className="ed-row">
          <label className="field grow">
            <span className="label">Normas o métodos (separados por coma)</span>
            <ListInput value={t.standards ?? []} onChange={(standards) => set({ standards })} placeholder="NMX-AA-008-SCFI-2016" />
          </label>
          <label className="field">
            <span className="label">Departamento</span>
            <input className="input" value={t.department ?? ''} onChange={(e) => set({ department: e.target.value || undefined })} />
          </label>
        </div>
        <label className="field">
          <span className="label">Descripción o instrucciones</span>
          <textarea className="input" rows={2} value={t.description ?? ''} onChange={(e) => set({ description: e.target.value || undefined })} />
        </label>
        <div className="field">
          <span className="label">Firmas que lleva cada registro</span>
          <span className="key-checks">
            {[...SIGN_ROLES, ...(t.signatures ?? []).filter((r) => !SIGN_ROLES.includes(r))].map((r) => (
              <label key={r} className="check">
                <input type="checkbox" checked={(t.signatures ?? []).includes(r)}
                  onChange={(e) => set({ signatures: e.target.checked ? [...(t.signatures ?? []), r] : (t.signatures ?? []).filter((x) => x !== r) })} />
                {ROLE_LABEL[r] ?? `${r} (puesto que ya no existe)`}
              </label>
            ))}
          </span>
        </div>
      </section>

      {t.sections.map((s, i) => (
        <section key={i} className="card ed-section">
          <div className="ed-row">
            <label className="field grow">
              <span className="label">Sección {i + 1}</span>
              <input className="input section-title" value={s.title} placeholder="Ej. Calibración del potenciómetro"
                onChange={(e) => {
                  const auto = !s.key || s.key === toKey(s.title);
                  setSection(i, { ...s, title: e.target.value, key: auto ? toKey(e.target.value) : s.key });
                }} />
            </label>
            <ItemTools
              label={s.title || 'sección'}
              onUp={() => set({ sections: move(t.sections, i, -1) })}
              onDown={() => set({ sections: move(t.sections, i, 1) })}
              onRemove={() => set({ sections: t.sections.filter((_, j) => j !== i) })}
            />
          </div>
          {(s.fields?.length ?? 0) > 0 || !s.table ? (
            <div className="ed-sub">
              <h4>Campos</h4>
              <FieldList fields={s.fields ?? []} onChange={(fields) => setSection(i, { ...s, fields: fields.length ? fields : undefined })} addLabel="Campo" />
            </div>
          ) : null}
          {s.table ? (
            <TableDefEditor table={s.table} recordScope={scopeOf(t.sections, i)} onChange={(table) => setSection(i, { ...s, table })}
              onRemove={() => setSection(i, { ...s, table: undefined })} />
          ) : (
            <button type="button" className="link small" onClick={() =>
              setSection(i, { ...s, table: { key: `tabla${i + 1}`, title: '', columns: [{ key: 'idMuestra', label: 'ID de muestra', type: 'text', required: true }] } })}>
              + Agregar una tabla a esta sección
            </button>
          )}
        </section>
      ))}
      <button type="button" className="secondary" onClick={() => set({ sections: [...t.sections, { key: `seccion${t.sections.length + 1}`, title: '', fields: [] }] })}>
        + Sección
      </button>

      <section className="card">
        <h3>Resultados del registro</h3>
        <p className="muted small">
          Cálculos con todos los campos. Un registro <b>cumple</b> solo si se cumplen todos sus criterios.
        </p>
        <CalcList calcs={t.calculations ?? []} baseScope={scopeOf(t.sections, t.sections.length)} tables={tables} addLabel="Cálculo o criterio"
          onChange={(calculations) => set({ calculations })} />
      </section>
    </div>
  );
}
