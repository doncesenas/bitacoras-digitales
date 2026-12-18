import type { Role } from '@bitacoras/core';
import { useEffect, useState } from 'react';
import { api, type ApprovalStep, type OrganizationInfo } from '../api';
import { PinDialog } from '../components/PinDialog';
import { ROLE_LABEL } from '../roles';
import { fmtDateTime } from '../router';
import { flowText } from './TemplatesPage';

const SIGNERS: Role[] = ['calidad', 'jefe', 'calidad_documental', 'gerente_area'];

/** Ruta de firmas con que el laboratorio aprueba sus machotes. */
export function OrganizationPage() {
  const [org, setOrg] = useState<OrganizationInfo | null>(null);
  const [steps, setSteps] = useState<ApprovalStep[]>([]);
  const [ordered, setOrdered] = useState(true);
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = () =>
    api<OrganizationInfo>('/api/organization').then((o) => { setOrg(o); setSteps(o.flow); setOrdered(o.ordered); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  if (!org) return error ? <p className="error">{error}</p> : <p className="muted">Cargando…</p>;
  const dirty = JSON.stringify({ steps, ordered }) !== JSON.stringify({ steps: org.flow, ordered: org.ordered });
  const valid = steps.length > 0 && steps.every((s) => s.meaning.trim().length >= 2);
  const setStep = (i: number, patch: Partial<ApprovalStep>) => setSteps(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  const save = async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/organization/approval-flow', { method: 'PUT', body: { steps, ordered, pin } });
      setSigning(false);
      setSaved(true);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Organización</h2>
          <p className="muted">{org.name} · zona horaria {org.timezone}</p>
        </div>
      </div>
      <section className="card">
        <h3>Ruta de firmas para aprobar machotes</h3>
        <p className="muted">
          Actual: {flowText(org.flow, org.ordered)}.
          {org.changed_at && ` Última modificación: ${org.changed_by_name ?? '—'}, ${fmtDateTime(org.changed_at)}`}
        </p>
        <p className="muted small">Quien elabora un machote nunca puede firmarlo. Calidad documental puede cubrir un paso de calidad.</p>
        {org.canEdit ? (
          <>
            <ol className="ed-list flow-steps">
              {steps.map((s, i) => (
                <li key={i} className="ed-item ed-row">
                  <label className="field">
                    <span className="label">Firma {i + 1}: puesto</span>
                    <select className="input" value={s.role} onChange={(e) => setStep(i, { role: e.target.value as Role })}>
                      {SIGNERS.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  </label>
                  <label className="field grow">
                    <span className="label">Significado de la firma</span>
                    <input className="input" value={s.meaning} onChange={(e) => setStep(i, { meaning: e.target.value })} placeholder="Revisó, Aprobó, Autorizó…" />
                  </label>
                  <span className="item-tools">
                    <button type="button" className="icon" aria-label="Subir firma" onClick={() => i > 0 && setSteps(steps.map((x, j) => (j === i - 1 ? steps[i] : j === i ? steps[i - 1] : x)))}>↑</button>
                    <button type="button" className="icon danger" aria-label="Quitar firma" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>×</button>
                  </span>
                </li>
              ))}
            </ol>
            {steps.length < 5 && (
              <button type="button" className="secondary small" onClick={() => setSteps([...steps, { role: 'jefe', meaning: 'Aprobó' }])}>+ Firma</button>
            )}
            <div className="field">
              <label className="check">
                <input type="checkbox" checked={ordered} onChange={(e) => setOrdered(e.target.checked)} />
                Se firma en este orden (si no, cada firma se puede dar en cualquier orden)
              </label>
            </div>
            {saved && !dirty && <p className="notice" role="status">Ruta de firmas guardada.</p>}
            {error && !signing && <p className="error">{error}</p>}
            <div className="actions">
              <button className="secondary" disabled={!dirty} onClick={() => { setSteps(org.flow); setOrdered(org.ordered); }}>Deshacer</button>
              <button disabled={!dirty || !valid} onClick={() => { setError(null); setSigning(true); }}>Guardar ruta</button>
            </div>
          </>
        ) : (
          <p className="muted small">Solo calidad documental (ISO) o administración cambia la ruta de firmas.</p>
        )}
      </section>
      {signing && (
        <PinDialog title="Cambiar ruta de firmas" confirmLabel="Firmar cambio" busy={busy} error={error} onConfirm={save} onCancel={() => setSigning(false)}>
          <p>Nueva ruta: {flowText(steps, ordered)}. El cambio queda a tu nombre y aplica a los machotes que se envíen a revisión desde ahora.</p>
        </PinDialog>
      )}
    </div>
  );
}
