import type {
  CalcDef,
  ComputedResult,
  FieldDef,
  FieldValue,
  RecordData,
  TableDef,
  TemplateDef,
} from '@bitacoras/core';

interface Props {
  template: TemplateDef;
  data: RecordData;
  computed: ComputedResult;
  readOnly?: boolean;
  onChange?: (data: RecordData) => void;
  /** Rutas de campos que cambiaron respecto a la versión anterior (se resaltan). */
  changed?: Set<string>;
  showErrors?: boolean;
}

export function formatValue(v: FieldValue | undefined, decimals?: number): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'SÍ' : 'NO';
  if (typeof v === 'number' && decimals !== undefined) return v.toFixed(decimals);
  return String(v);
}

export function Verdict({ value, flag }: { value: FieldValue | undefined; flag?: boolean }) {
  if (value === null || value === undefined) return <span className="badge pending">Pendiente</span>;
  if (flag) return <span className={`badge ${value ? 'warn' : 'neutral'}`}>{value ? 'SÍ' : 'NO'}</span>;
  return <span className={`badge ${value ? 'ok' : 'fail'}`}>{value ? 'Cumple' : 'No cumple'}</span>;
}

function FieldInput({
  field, value, onChange, readOnly, error, changed,
}: {
  field: FieldDef;
  value: FieldValue;
  onChange: (v: FieldValue) => void;
  readOnly?: boolean;
  error?: string;
  changed?: boolean;
}) {
  const cls = `input ${error ? 'has-error' : ''} ${changed ? 'changed' : ''}`;
  if (readOnly) {
    return <span className={`value ${changed ? 'changed' : ''}`}>{formatValue(value, field.decimals)}</span>;
  }
  const common = { className: cls, 'aria-label': field.label, title: error ?? field.help };
  switch (field.type) {
    case 'number':
      return (
        <input
          {...common}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value === null || value === undefined ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        />
      );
    case 'date':
      return <input {...common} type="date" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || null)} />;
    case 'select':
      return (
        <select {...common} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">Elegir…</option>
          {field.options?.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    case 'boolean':
      return (
        <select {...common} value={value === null || value === undefined ? '' : value ? 'si' : 'no'}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'si')}>
          <option value="">—</option>
          <option value="si">SÍ</option>
          <option value="no">NO</option>
        </select>
      );
    default:
      return <input {...common} type="text" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || null)} />;
  }
}

function CalcCell({ calc, value }: { calc: CalcDef; value: FieldValue | undefined }) {
  if (calc.kind === 'criterion') return <Verdict value={value} />;
  if (calc.kind === 'flag') return <Verdict value={value} flag />;
  return <span className="value calc">{formatValue(value, calc.decimals)}{calc.unit ? ` ${calc.unit}` : ''}</span>;
}

let rowCounter = 0;
const newRowId = () => `r${Date.now().toString(36)}${(rowCounter++).toString(36)}`;

export function TemplateForm({ template, data, computed, readOnly, onChange, changed, showErrors }: Props) {
  const errorAt = (path: string) => (showErrors ? computed.errors.find((e) => e.path === path)?.message : undefined);

  const setField = (key: string, v: FieldValue) =>
    onChange?.({ ...data, fields: { ...data.fields, [key]: v } });

  const setCell = (table: TableDef, rowId: string, key: string, v: FieldValue) => {
    const rows = data.tables[table.key] ?? [];
    const exists = rows.some((r) => r.rowId === rowId);
    const next = exists
      ? rows.map((r) => (r.rowId === rowId ? { ...r, values: { ...r.values, [key]: v } } : r))
      : [...rows, { rowId, values: { [key]: v } }];
    onChange?.({ ...data, tables: { ...data.tables, [table.key]: next } });
  };

  const addRow = (table: TableDef) =>
    onChange?.({ ...data, tables: { ...data.tables, [table.key]: [...(data.tables[table.key] ?? []), { rowId: newRowId(), values: {} }] } });

  const removeRow = (table: TableDef, rowId: string) =>
    onChange?.({ ...data, tables: { ...data.tables, [table.key]: (data.tables[table.key] ?? []).filter((r) => r.rowId !== rowId) } });

  return (
    <div className="template-form">
      {template.sections.map((section) => (
        <section key={section.key} className="card">
          <h3>{section.title}</h3>
          {section.fields && (
            <div className="fields">
              {section.fields.map((f) => (
                <label key={f.key} className="field">
                  <span className="label">
                    {f.label}
                    {f.unit && <small> ({f.unit})</small>}
                    {f.required && !readOnly && <span className="req"> *</span>}
                  </span>
                  <FieldInput
                    field={f}
                    value={data.fields[f.key] ?? null}
                    readOnly={readOnly}
                    onChange={(v) => setField(f.key, v)}
                    error={errorAt(`fields.${f.key}`)}
                    changed={changed?.has(`fields.${f.key}`)}
                  />
                  {errorAt(`fields.${f.key}`) && <small className="error">{errorAt(`fields.${f.key}`)}</small>}
                </label>
              ))}
            </div>
          )}
          {section.table && (
            <TableEditor
              table={section.table}
              data={data}
              computed={computed}
              readOnly={readOnly}
              changed={changed}
              errorAt={errorAt}
              onCell={setCell}
              onAdd={addRow}
              onRemove={removeRow}
            />
          )}
        </section>
      ))}

      {(template.calculations?.length ?? 0) > 0 && (
        <section className="card results">
          <h3>Resultados</h3>
          <dl>
            {template.calculations!.map((c) => (
              <div key={c.key} className="result-row">
                <dt>{c.label}</dt>
                <dd><CalcCell calc={c} value={computed.calculations[c.key]} /></dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

function TableEditor({
  table, data, computed, readOnly, changed, errorAt, onCell, onAdd, onRemove,
}: {
  table: TableDef;
  data: RecordData;
  computed: ComputedResult;
  readOnly?: boolean;
  changed?: Set<string>;
  errorAt: (p: string) => string | undefined;
  onCell: (t: TableDef, rowId: string, key: string, v: FieldValue) => void;
  onAdd: (t: TableDef) => void;
  onRemove: (t: TableDef, rowId: string) => void;
}) {
  const rows = computed.tables[table.key] ?? [];
  const captured = data.tables[table.key] ?? [];
  const fixedLabel = (id: string) => table.fixedRows?.find((r) => r.id === id)?.label;

  return (
    <div className="table-wrap">
      <table className="grid">
        <thead>
          <tr>
            {table.fixedRows && <th>Pesa / punto</th>}
            {table.constantColumns?.map((c) => (
              <th key={c.key} className="const">{c.label}{c.unit && <small> ({c.unit})</small>}</th>
            ))}
            {table.columns.map((c) => (
              <th key={c.key}>{c.label}{c.unit && <small> ({c.unit})</small>}</th>
            ))}
            {table.rowCalculations?.map((c) => <th key={c.key} className="calc">{c.label}</th>)}
            {!readOnly && !table.fixedRows && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const values = captured.find((r) => r.rowId === row.rowId)?.values ?? {};
            return (
              <tr key={row.rowId}>
                {table.fixedRows && <th scope="row">{fixedLabel(row.rowId)}</th>}
                {table.constantColumns?.map((c) => (
                  <td key={c.key} className="const">{formatValue(row.values[c.key], c.decimals)}</td>
                ))}
                {table.columns.map((c) => {
                  const path = `tables.${table.key}.${row.rowId}.${c.key}`;
                  return (
                    <td key={c.key}>
                      <FieldInput
                        field={c}
                        value={values[c.key] ?? null}
                        readOnly={readOnly}
                        onChange={(v) => onCell(table, row.rowId, c.key, v)}
                        error={errorAt(path)}
                        changed={changed?.has(path)}
                      />
                    </td>
                  );
                })}
                {table.rowCalculations?.map((c) => (
                  <td key={c.key} className="calc"><CalcCell calc={c} value={row.values[c.key]} /></td>
                ))}
                {!readOnly && !table.fixedRows && (
                  <td>
                    <button type="button" className="icon" aria-label="Quitar fila" onClick={() => onRemove(table, row.rowId)}>×</button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!readOnly && !table.fixedRows && (
        <button type="button" className="secondary" onClick={() => onAdd(table)}>+ Agregar fila</button>
      )}
      {errorAt(`tables.${table.key}`) && <small className="error">{errorAt(`tables.${table.key}`)}</small>}
    </div>
  );
}

/** Convierte "6,86" en 6.86 en los campos numéricos antes de guardar. */
export function cleanData(template: TemplateDef, data: RecordData): RecordData {
  const toNum = (f: FieldDef, v: FieldValue) => {
    if (f.type !== 'number' || typeof v !== 'string') return v;
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : v;
  };
  const out: RecordData = { fields: { ...data.fields }, tables: {} };
  for (const s of template.sections) {
    for (const f of s.fields ?? []) if (f.key in out.fields) out.fields[f.key] = toNum(f, out.fields[f.key]);
    if (s.table) {
      const t = s.table;
      out.tables[t.key] = (data.tables[t.key] ?? []).map((r) => {
        const values = { ...r.values };
        for (const c of t.columns) if (c.key in values) values[c.key] = toNum(c, values[c.key]);
        return { rowId: r.rowId, values };
      });
    }
  }
  return out;
}

/** Rutas de los valores que cambiaron entre dos versiones. */
export function diffPaths(a: RecordData | null, b: RecordData | null): Set<string> {
  const out = new Set<string>();
  if (!a || !b) return out;
  for (const k of new Set([...Object.keys(a.fields), ...Object.keys(b.fields)]))
    if ((a.fields[k] ?? null) !== (b.fields[k] ?? null)) out.add(`fields.${k}`);
  for (const t of new Set([...Object.keys(a.tables), ...Object.keys(b.tables)])) {
    const ra = a.tables[t] ?? [];
    const rb = b.tables[t] ?? [];
    for (const row of rb) {
      const prev = ra.find((r) => r.rowId === row.rowId);
      for (const k of new Set([...Object.keys(row.values), ...Object.keys(prev?.values ?? {})]))
        if ((prev?.values[k] ?? null) !== (row.values[k] ?? null)) out.add(`tables.${t}.${row.rowId}.${k}`);
    }
  }
  return out;
}
