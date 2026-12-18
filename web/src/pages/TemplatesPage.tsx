/**
 * Machotes: listado, detalle con versiones, editor de borradores y firmas de aprobación.
 * El servidor decide quién puede qué; aquí solo se esconden los botones que no aplican.
 */
import { computeRecord, emptyRecord, validateTemplate, type RecordData, type TemplateDef } from '@bitacoras/core';
import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  api,
  session,
  type ApprovalStep,
  type Area,
  type DraftDetail,
  type TemplateDetail,
  type TemplateList,
} from '../api';
import { PinDialog } from '../components/PinDialog';
import { TemplateEditor } from '../components/TemplateEditor';
import { cleanData, TemplateForm, Verdict } from '../components/TemplateForm';
import { can, LOGBOOK_OPEN_ROLES, ROLE_LABEL, TEMPLATE_AUTHOR_ROLES } from '../roles';
import { fmtDate, fmtDateTime, go } from '../router';

const STATUS_LABEL: Record<DraftDetail['status'], string> = {
  borrador: 'Borrador',
  en_revision: 'En revisión',
  publicado: 'Publicado',
  descartado: 'Descartado',
};

export const flowText = (flow: ApprovalStep[], ordered = true) =>
  flow.map((s) => `${ROLE_LABEL[s.role]} (${s.meaning})`).join(ordered ? ' → ' : ' + ') + (ordered ? '' : ', en cualquier orden');

function useAreas() {
  const [areas, setAreas] = useState<Area[]>([]);
  useEffect(() => { api<Area[]>('/api/areas').then(setAreas).catch(() => setAreas([])); }, []);
  return areas;
}

// ------------------------------------------------------------------ vista previa

class PreviewBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: string | null; key: string }> {
  state = { error: null as string | null, key: this.props.resetKey };
  static getDerivedStateFromError(e: Error) { return { error: e.message }; }
  static getDerivedStateFromProps(p: { resetKey: string }, s: { key: string }) {
    return p.resetKey !== s.key ? { error: null, key: p.resetKey } : null;
  }
  render() {
    if (this.state.error) return <p className="notice warn">La vista previa no se puede mostrar todavía: {this.state.error}</p>;
    return this.props.children;
  }
}

/** Vista previa interactiva: calidad puede capturar datos de prueba y ver si los cálculos dan lo esperado. */
export function TemplatePreview({ template }: { template: TemplateDef }) {
  const [data, setData] = useState<RecordData>(() => emptyRecord(template));
  const computed = useMemo(() => {
    try {
      return computeRecord(template, cleanData(template, data));
    } catch (e) {
      return { calculations: {}, tables: {}, complies: null, errors: [{ path: '', message: (e as Error).message }] };
    }
  }, [template, data]);
  const shape = JSON.stringify(template.sections.map((s) => [s.key, s.table?.key, s.table?.fixedRows?.map((r) => r.id)]));
  return (
    <div className="preview">
      <div className="preview-head">
        <div>
          <div className="code">{template.code || 'SIN-CÓDIGO'} · v{template.version}</div>
          <h3>{template.name || 'Bitácora sin nombre'}</h3>
          {template.standards?.length > 0 && <p className="muted small">{template.standards.join(', ')}</p>}
        </div>
        <Verdict value={computed.complies} />
      </div>
      {template.description && <p className="muted">{template.description}</p>}
      <PreviewBoundary resetKey={JSON.stringify(template)}>
        <TemplateForm key={shape} template={template} data={data} computed={computed} onChange={setData} />
      </PreviewBoundary>
      <button type="button" className="link small" onClick={() => setData(emptyRecord(template))}>Borrar datos de prueba</button>
    </div>
  );
}

// ------------------------------------------------------------------ listado

export function TemplatesPage() {
  const [list, setList] = useState<TemplateList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const role = session.user!.role;
  useEffect(() => { api<TemplateList>('/api/templates').then(setList).catch((e) => setError(e.message)); }, []);

  if (error) return <p className="error">{error}</p>;
  if (!list) return <p className="muted">Cargando machotes…</p>;
  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Machotes</h2>
          <p className="muted">Formatos aprobados con los que se abren las bitácoras. Ruta de firmas: {flowText(list.flow, list.ordered)}.</p>
        </div>
        {can(role, TEMPLATE_AUTHOR_ROLES) && <button onClick={() => setCreating(true)}>+ Nuevo machote</button>}
      </div>
      {creating && <NewTemplateForm onCancel={() => setCreating(false)} />}

      {list.drafts.length > 0 && (
        <section>
          <h3 className="area">En elaboración</h3>
          <table className="list">
            <thead><tr><th>Código</th><th>Nombre</th><th>Estado</th><th>Área</th><th>Elaboró</th><th>Actualizado</th></tr></thead>
            <tbody>
              {list.drafts.map((d) => (
                <tr key={d.id} className="clickable" onClick={() => go(`/machotes/borrador/${d.id}`)}>
                  <td className="mono">{d.code || '—'}{d.base_version ? ` v${d.base_version + 1}` : ' v1'}</td>
                  <td>{d.name || <span className="muted">Sin nombre</span>}</td>
                  <td>
                    <span className={`badge ${d.status === 'en_revision' ? 'open' : 'neutral'}`}>{STATUS_LABEL[d.status]}</span>
                    {d.status === 'borrador' && d.last_comment && <span className="badge warn">Con observaciones</span>}
                  </td>
                  <td>{d.area_name}</td>
                  <td>{d.created_by_name}</td>
                  <td>{fmtDateTime(d.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section>
        <h3 className="area">Vigentes</h3>
        {list.current.length === 0 && <p className="muted">No hay machotes aprobados en tus áreas.</p>}
        {list.current.length > 0 && (
          <table className="list">
            <thead><tr><th>Código</th><th>Nombre</th><th>Versión</th><th>Área</th><th>Aprobó</th><th>Bitácoras</th></tr></thead>
            <tbody>
              {list.current.map((t) => (
                <tr key={t.id} className="clickable" onClick={() => go(`/machotes/${t.id}`)}>
                  <td className="mono">{t.code}</td>
                  <td>{t.name}</td>
                  <td>v{t.version}</td>
                  <td>{t.area}</td>
                  <td title={fmtDateTime(t.approved_at)}>{t.approved_by_name} · {fmtDate(t.approved_at)}</td>
                  <td>{t.logbooks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function NewTemplateForm({ onCancel }: { onCancel: () => void }) {
  const areas = useAreas();
  const [areaId, setAreaId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!areaId && areas[0]) setAreaId(areas[0].id); }, [areas, areaId]);

  const create = async () => {
    setBusy(true);
    setError(null);
    const definition: TemplateDef = {
      code, name, version: 1, area: '', standards: [], signatures: ['analista', 'gerente_area'],
      sections: [{ key: 'datosGenerales', title: 'Datos generales', fields: [{ key: 'fecha', label: 'Fecha', type: 'date', required: true }] }],
    };
    try {
      const r = await api<{ id: string }>('/api/template-drafts', { method: 'POST', body: { areaId, definition } });
      go(`/machotes/borrador/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h3>Nuevo machote</h3>
      <div className="ed-row">
        <label className="field">
          <span className="label">Área</span>
          <select className="input" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="field small">
          <span className="label">Código</span>
          <input className="input mono" value={code} placeholder="PM-DQO" onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))} />
        </label>
        <label className="field grow">
          <span className="label">Nombre de la bitácora</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Determinación de DQO" />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="secondary" onClick={onCancel}>Cancelar</button>
        <button disabled={busy || !areaId || code.length < 2 || !name.trim()} onClick={create}>Crear borrador</button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ detalle de un machote aprobado

export function TemplateDetailPage({ id }: { id: string }) {
  const [t, setT] = useState<TemplateDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const role = session.user!.role;
  useEffect(() => {
    setT(null);
    api<TemplateDetail>(`/api/templates/${id}`).then(setT).catch((e) => setError(e.message));
  }, [id]);

  if (error && !t) return <p className="error">{error}</p>;
  if (!t) return <p className="muted">Cargando…</p>;
  const current = t.versions[0]?.id === t.id;

  const newVersion = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>('/api/template-drafts', { method: 'POST', body: { fromTemplateId: t.id, areaId: t.area_id } });
      go(`/machotes/borrador/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="code"><a href="#/machotes">Machotes</a> · {t.code} v{t.version}</div>
          <h2>{t.name}</h2>
          <p className="muted">
            {t.area} · elaboró {t.created_by_name ?? '—'} · aprobó {t.approved_by_name} el {fmtDate(t.approved_at)}
            {!current && ' · '}{!current && <span className="badge warn">Versión anterior</span>}
          </p>
        </div>
        <div className="actions">
          {current && can(role, TEMPLATE_AUTHOR_ROLES) && <button className="secondary" disabled={busy} onClick={newVersion}>Crear versión {t.version + 1}</button>}
          {current && can(role, LOGBOOK_OPEN_ROLES) && <button onClick={() => setOpening(true)}>Abrir bitácora</button>}
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {opening && <OpenLogbookDialog template={t} onCancel={() => setOpening(false)} />}

      <div className="editor-layout">
        <div>
          <TemplatePreview template={t.definition} />
        </div>
        <aside className="card">
          <h3>Versiones</h3>
          <ul className="history">
            {t.versions.map((v) => (
              <li key={v.id}>
                {v.id === t.id ? <b>v{v.version}</b> : <a href={`#/machotes/${v.id}`}>v{v.version}</a>}
                {' '}· {v.approved_by_name} · {fmtDate(v.approved_at)}
              </li>
            ))}
          </ul>
          <p className="muted small">Una versión aprobada nunca cambia. Al aprobar una nueva, los libros abiertos con la anterior se conservan pero ya no reciben capturas.</p>
        </aside>
      </div>
    </div>
  );
}

function OpenLogbookDialog({ template, onCancel }: { template: TemplateDetail; onCancel: () => void }) {
  const areas = useAreas();
  const [areaId, setAreaId] = useState(template.area_id ?? '');
  const [code, setCode] = useState('');
  const [title, setTitle] = useState(template.name);
  const [equipment, setEquipment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ code: string }>(`/api/templates/${template.id}/next-code`).then((r) => setCode(r.code)).catch(() => {}); }, [template.id]);
  useEffect(() => { if (!areaId && areas[0]) setAreaId(areas[0].id); }, [areas, areaId]);

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>('/api/logbooks', {
        method: 'POST', body: { templateId: template.id, code, title, equipment: equipment || undefined, areaId },
      });
      go(`/bitacora/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Abrir bitácora">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); open(); }}>
        <h2>Abrir bitácora</h2>
        <p className="muted">Libro nuevo con {template.code} v{template.version}. Los folios empiezan en 1.</p>
        <label className="field">
          <span className="label">Código del libro</span>
          <input className="input mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))} />
        </label>
        <label className="field">
          <span className="label">Título</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Área</span>
          <select className="input" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="label">Equipo (opcional)</span>
          <input className="input" value={equipment} onChange={(e) => setEquipment(e.target.value)} placeholder="EHS-BAN-008" />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" className="secondary" onClick={onCancel}>Cancelar</button>
          <button type="submit" disabled={busy || code.length < 2 || title.trim().length < 3 || !areaId}>Abrir</button>
        </div>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ borrador

export function DraftPage({ id }: { id: string }) {
  const [d, setD] = useState<DraftDetail | null>(null);
  const [def, setDef] = useState<TemplateDef | null>(null);
  const [areaId, setAreaId] = useState('');
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [tab, setTab] = useState<'editar' | 'vista'>('editar');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const areas = useAreas();
  const user = session.user!;

  const load = useCallback(async () => {
    try {
      const r = await api<DraftDetail>(`/api/template-drafts/${id}`);
      setD(r);
      setDef(r.definition);
      setAreaId(r.area_id);
      setDirty(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const issues = useMemo(() => (def ? validateTemplate(def) : []), [def]);

  // Aviso al salir con cambios sin guardar.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (error && !d) return <p className="error">{error}</p>;
  if (!d || !def) return <p className="muted">Cargando…</p>;

  const editable = d.status === 'borrador' && can(user.role, TEMPLATE_AUTHOR_ROLES);
  const isAuthor = d.created_by === user.id;

  const act = async (fn: () => Promise<unknown>, okMsg?: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (okMsg) setSaved(okMsg);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () => act(() => api(`/api/template-drafts/${id}`, { method: 'PUT', body: { definition: def, areaId } }), 'Cambios guardados');
  const submit = () => act(() => api(`/api/template-drafts/${id}/submit`, { method: 'POST' }), 'Enviado a revisión');
  const withdraw = () => act(() => api(`/api/template-drafts/${id}/withdraw`, { method: 'POST' }), 'Regresó a borrador');
  const discard = () => act(async () => { await api(`/api/template-drafts/${id}/discard`, { method: 'POST' }); go('/machotes'); });

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="code"><a href="#/machotes">Machotes</a> · {d.code || 'sin código'} v{def.version}</div>
          <h2>{def.name || 'Machote sin nombre'}</h2>
          <p className="muted">
            <span className={`badge ${d.status === 'en_revision' ? 'open' : d.status === 'publicado' ? 'ok' : 'neutral'}`}>{STATUS_LABEL[d.status]}</span>
            {' '}{d.area_name} · elaboró {d.created_by_name}{d.created_by_title ? ` (${d.created_by_title})` : ''}
            {d.base_template && ' · cambio de versión'}
          </p>
        </div>
        {d.status === 'publicado' && d.published_template && <button onClick={() => go(`/machotes/${d.published_template}`)}>Ver machote publicado</button>}
      </div>

      {d.status === 'borrador' && d.last_comment && (
        <p className="notice warn"><b>Devuelto con observaciones:</b> {d.last_comment}</p>
      )}
      {error && <p className="error">{error}</p>}
      {saved && !error && <p className="notice" role="status">{saved}</p>}

      {(d.status === 'en_revision' || d.approvals.length > 0) && <ApprovalPanel d={d} onDone={load} />}

      {editable && (
        <div className="draft-bar card">
          <label className="field">
            <span className="label">Área</span>
            <select className="input" value={areaId} onChange={(e) => { setAreaId(e.target.value); setDirty(true); }}>
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <span className={issues.length ? 'warn-text' : 'muted'}>
            {issues.length ? `${issues.length} pendiente${issues.length > 1 ? 's' : ''} antes de enviar` : 'Listo para enviar a revisión'}
          </span>
          <div className="actions">
            {confirmDiscard ? (
              <>
                <span>¿Descartar el borrador?</span>
                <button className="secondary" onClick={() => setConfirmDiscard(false)}>No</button>
                <button className="danger-btn" disabled={busy} onClick={discard}>Sí, descartar</button>
              </>
            ) : (
              <button className="secondary" onClick={() => setConfirmDiscard(true)}>Descartar</button>
            )}
            <button className="secondary" disabled={busy || !dirty} onClick={save}>{dirty ? 'Guardar' : 'Guardado'}</button>
            <button disabled={busy || dirty || issues.length > 0} title={dirty ? 'Guarda primero' : undefined} onClick={submit}>Enviar a revisión</button>
          </div>
        </div>
      )}
      {d.status === 'en_revision' && can(user.role, TEMPLATE_AUTHOR_ROLES) && (
        <div className="actions">
          <span className="muted">En revisión no se edita. {isAuthor ? 'Si necesitas cambiarlo, retíralo:' : ''} las firmas que ya tenga se pierden al cambiarlo.</span>
          <button className="secondary" disabled={busy} onClick={withdraw}>Retirar de revisión</button>
        </div>
      )}

      {editable && issues.length > 0 && (
        <details className="card issues" open={issues.length <= 5}>
          <summary>Pendientes ({issues.length})</summary>
          <ul>{issues.map((i, n) => <li key={n}>{i.message}</li>)}</ul>
        </details>
      )}

      {editable && (
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'editar'} className={tab === 'editar' ? '' : 'secondary'} onClick={() => setTab('editar')}>Editar</button>
          <button role="tab" aria-selected={tab === 'vista'} className={tab === 'vista' ? '' : 'secondary'} onClick={() => setTab('vista')}>Vista previa</button>
        </div>
      )}
      <div className={`editor-layout ${editable ? `show-${tab}` : 'show-vista'}`}>
        {editable && (
          <div className="pane-edit">
            <TemplateEditor value={def} codeLocked={!!d.base_template} onChange={(t) => { setDef(t); setDirty(true); setSaved(null); }} />
          </div>
        )}
        <div className="pane-preview">
          <div className="sticky-preview card">
            <h3 className="muted small">Así lo verá el analista (puedes probar los cálculos)</h3>
            <TemplatePreview template={def} />
          </div>
        </div>
      </div>
    </div>
  );
}

function ApprovalPanel({ d, onDone }: { d: DraftDetail; onDone: () => void }) {
  const [decision, setDecision] = useState<'aprobado' | 'rechazado' | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = d.approvals.filter((a) => a.decision === 'aprobado' && a.definition_hash === d.hash);

  const sign = async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/template-drafts/${d.id}/approvals`, { method: 'POST', body: { decision, comment: comment || undefined, pin } });
      setDecision(null);
      setComment('');
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card approvals">
      <h3>Firmas de aprobación {d.round > 1 && <small className="muted">(revisión {d.round})</small>}</h3>
      {!d.ordered && <p className="muted small">Estas firmas se pueden dar en cualquier orden.</p>}
      <ol className="steps">
        {d.flow.map((s, i) => {
          const a = valid.find((x) => x.step === i);
          const isNext = d.ordered ? d.nextStep === i : !a && d.status === 'en_revision';
          return (
            <li key={i} className={a ? 'done' : isNext ? 'next' : ''}>
              <b>{s.meaning}</b> · {ROLE_LABEL[s.role]}
              {a && <> · {a.name}{a.title ? ` (${a.title})` : ''} · {fmtDateTime(a.signed_at)}{a.comment && <> · “{a.comment}”</>}</>}
              {!a && isNext && <span className="muted"> · pendiente</span>}
            </li>
          );
        })}
      </ol>
      {d.canSign && (
        <div className="sign-box">
          <label className="field">
            <span className="label">Comentario (obligatorio si se rechaza)</span>
            <textarea className="input" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <div className="actions">
            <button className="secondary" disabled={!comment.trim()} onClick={() => setDecision('rechazado')}>Rechazar y regresar</button>
            <button onClick={() => setDecision('aprobado')}>Firmar: {d.flow[d.nextStep!]?.meaning}</button>
          </div>
        </div>
      )}
      {d.status === 'en_revision' && !d.canSign && d.created_by === session.user!.id && (
        <p className="muted small">Quien elabora un machote no puede firmar su aprobación.</p>
      )}
      {decision && (
        <PinDialog
          title={decision === 'aprobado' ? `Firmar: ${d.flow[d.nextStep!]?.meaning}` : 'Rechazar machote'}
          confirmLabel={decision === 'aprobado' ? 'Firmar' : 'Rechazar'}
          busy={busy}
          error={error}
          onCancel={() => { setDecision(null); setError(null); }}
          onConfirm={sign}
        >
          <p>
            {decision === 'aprobado'
              ? valid.length === d.flow.length - 1
                ? `Con tu firma se publica ${d.code} v${d.definition.version} y queda disponible para abrir bitácoras.`
                : `Tu firma queda ligada a este contenido exacto. Si el machote cambia, se revisa de nuevo.`
              : `Regresa a borrador con tu comentario: “${comment}”`}
          </p>
        </PinDialog>
      )}
    </section>
  );
}
