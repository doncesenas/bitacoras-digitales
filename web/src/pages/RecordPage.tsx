import { computeRecord, type RecordData } from '@bitacoras/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, session, type RecordDetail, type RecordVersion, type StoredComputed } from '../api';
import { PinDialog } from '../components/PinDialog';
import { cleanData, diffPaths, TemplateForm, Verdict } from '../components/TemplateForm';
import { can, CAPTURE_ROLES, REVIEW_ROLES } from '../roles';
import { fmtDate, fmtDateTime, go } from '../router';

const KIND_LABEL: Record<RecordVersion['kind'], string> = {
  create: 'Captura',
  correct: 'Corrección del mismo día',
  sign: 'Firma',
  amend: 'Enmienda aprobada',
};

type Mode = { type: 'view' } | { type: 'correct' } | { type: 'amend' };

export function RecordPage({ id }: { id: string }) {
  const [rec, setRec] = useState<RecordDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>({ type: 'view' });
  const [viewing, setViewing] = useState<number | null>(null);

  const load = useCallback(() => {
    api<RecordDetail>(`/api/records/${id}`).then(setRec).catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!rec) return <p className="muted">Cargando registro…</p>;

  const dataVersions = rec.versions.filter((v) => v.kind !== 'sign');
  const shown = viewing === null ? dataVersions[dataVersions.length - 1] : dataVersions.find((v) => v.version === viewing)!;
  const idx = dataVersions.indexOf(shown);
  const changed = idx > 0 ? diffPaths(dataVersions[idx - 1].data, shown.data) : undefined;

  if (mode.type !== 'view') {
    return <EditRecord rec={rec} mode={mode.type} onDone={() => { setMode({ type: 'view' }); setViewing(null); load(); }} />;
  }

  const user = session.user!;
  const canCapture = can(user.role, CAPTURE_ROLES);
  const canReview = can(user.role, REVIEW_ROLES);
  const shownComputed: StoredComputed = shown.computed ?? computeRecord(rec.definition, shown.data!);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="code">
            <a href={`#/bitacora/${rec.logbook_id}`}>{rec.logbook_code}</a> · folio {String(rec.folio).padStart(3, '0')} · {fmtDate(rec.record_day)}
          </div>
          <h2>{rec.logbook_title}</h2>
          <p>
            {rec.sealed ? <span className="badge neutral">Sellado: solo admite enmiendas</span> : <span className="badge open">Abierto: se puede corregir hoy</span>}
          </p>
        </div>
        <Verdict value={shownComputed.complies} />
      </div>

      {viewing !== null && viewing !== dataVersions[dataVersions.length - 1].version && (
        <p className="notice">
          Estás viendo la versión {viewing} ({KIND_LABEL[shown.kind]}). Los valores que cambiaron respecto a la anterior están resaltados.{' '}
          <button className="link" onClick={() => setViewing(null)}>Ver versión vigente</button>
        </p>
      )}
      {shownComputed.flags?.map((f) => <p key={f} className="notice warn">{f}</p>)}

      <TemplateForm template={rec.definition} data={shown.data!} computed={shownComputed} readOnly changed={changed} />

      <section className="card">
        <h3>Firmas de la versión vigente</h3>
        {rec.signatures.length === 0 && <p className="muted">Sin firmas todavía.</p>}
        <ul className="signatures">
          {rec.signatures.map((s, i) => (
            <li key={i}><strong>{s.meaning}</strong>: {s.name} ({s.initials}) · {fmtDateTime(s.at)}</li>
          ))}
        </ul>
        <SignButtons rec={rec} canReview={canReview} onSigned={load} />
      </section>

      <section className="card">
        <h3>Historial (nada se borra)</h3>
        <ol className="history">
          {rec.versions.map((v) => (
            <li key={v.version} className={v.kind}>
              <div>
                <strong>v{v.version} · {KIND_LABEL[v.kind]}</strong>
                {v.kind === 'sign' && `: ${v.reason}`} por {v.author_name}
                {v.approver_name && `, aprobada por ${v.approver_name}`}
              </div>
              <div className="muted">
                {fmtDateTime(v.server_time)}
                {v.device_time && Math.abs(Date.parse(v.device_time) - Date.parse(v.server_time)) > 60_000 &&
                  ` · capturado en el dispositivo ${fmtDateTime(v.device_time)}`}
              </div>
              {v.kind !== 'sign' && v.reason && <div>Motivo: {v.reason}</div>}
              <div className="hash" title={`Huella: ${v.hash}\nAnterior: ${v.prev_hash}`}>#{v.seq} · huella {v.hash.slice(0, 12)}…</div>
              {v.kind !== 'sign' && (
                <button className="link" onClick={() => setViewing(v.version)}>Ver esta versión</button>
              )}
            </li>
          ))}
        </ol>
      </section>

      <div className="sticky-actions">
        <button className="secondary" onClick={() => go(`/bitacora/${rec.logbook_id}`)}>Volver</button>
        {canCapture && !rec.sealed && <button onClick={() => setMode({ type: 'correct' })}>Corregir</button>}
        {canCapture && rec.sealed && <button onClick={() => setMode({ type: 'amend' })}>Solicitar enmienda</button>}
      </div>
    </div>
  );
}

function SignButtons({ rec, canReview, onSigned }: { rec: RecordDetail; canReview: boolean; onSigned: () => void }) {
  const [meaning, setMeaning] = useState<'Realizó' | 'Revisó' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const user = session.user!;
  const already = (m: string) => rec.signatures.some((s) => s.meaning === m && s.initials === user.initials);

  return (
    <div className="actions">
      {!already('Realizó') && can(user.role, CAPTURE_ROLES) && (
        <button className="secondary" onClick={() => setMeaning('Realizó')}>Firmar como quien realizó</button>
      )}
      {canReview && !already('Revisó') && <button className="secondary" onClick={() => setMeaning('Revisó')}>Firmar revisión</button>}
      {meaning && (
        <PinDialog
          title={meaning === 'Revisó' ? 'Firmar revisión' : 'Firmar realización'}
          busy={busy}
          error={error}
          onCancel={() => setMeaning(null)}
          onConfirm={async (pin) => {
            setBusy(true);
            setError(null);
            try {
              await api(`/api/records/${rec.id}/signatures`, { method: 'POST', body: { meaning, pin } });
              setMeaning(null);
              onSigned();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <p>Firmas la versión vigente del folio {rec.folio}. Si después se corrige, la firma se tiene que repetir.</p>
        </PinDialog>
      )}
    </div>
  );
}

function EditRecord({ rec, mode, onDone }: { rec: RecordDetail; mode: 'correct' | 'amend'; onDone: () => void }) {
  const [data, setData] = useState<RecordData>(rec.data);
  const [reason, setReason] = useState('');
  const [approverEmail, setApproverEmail] = useState('');
  const [approverPin, setApproverPin] = useState('');
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const computed = useMemo(() => computeRecord(rec.definition, data), [rec.definition, data]);
  const changed = useMemo(() => diffPaths(rec.data, cleanData(rec.definition, data)), [rec, data]);
  const minReason = mode === 'amend' ? 10 : 3;
  const ready = changed.size > 0 && reason.trim().length >= minReason && (mode === 'correct' || (approverEmail && approverPin.length >= 4));

  const submit = async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      const clean = cleanData(rec.definition, data);
      if (mode === 'correct') {
        await api(`/api/records/${rec.id}/corrections`, { method: 'POST', body: { data: clean, reason, pin } });
      } else {
        await api(`/api/records/${rec.id}/amendments`, { method: 'POST', body: { data: clean, reason, pin, approverEmail, approverPin } });
      }
      onDone();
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
          <div className="code">{rec.logbook_code} · folio {String(rec.folio).padStart(3, '0')}</div>
          <h2>{mode === 'correct' ? 'Corregir registro' : 'Solicitar enmienda'}</h2>
          <p className="muted">
            {mode === 'correct'
              ? 'La versión actual se conserva. Tu corrección queda como versión nueva con tu nombre, la hora y el motivo.'
              : 'El registro está sellado. La enmienda no borra el dato original y requiere que la apruebe con su PIN otra persona que revise el área (gerente, calidad o jefatura).'}
          </p>
        </div>
        <Verdict value={computed.complies} />
      </div>
      <TemplateForm template={rec.definition} data={data} computed={computed} onChange={setData} changed={changed} showErrors />
      <section className="card">
        <label className="field">
          <span className="label">Motivo {mode === 'amend' ? 'de la enmienda' : 'de la corrección'} *</span>
          <textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder={mode === 'correct' ? 'Ej. error de transcripción en la lectura 2' : 'Ej. se verificó contra el registro impreso del equipo'} />
        </label>
        {mode === 'amend' && (
          <div className="fields">
            <label className="field">
              <span className="label">Correo de quien aprueba *</span>
              <input className="input" type="email" value={approverEmail} onChange={(e) => setApproverEmail(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">PIN de quien aprueba *</span>
              <input className="input" type="password" inputMode="numeric" value={approverPin} onChange={(e) => setApproverPin(e.target.value)} />
            </label>
          </div>
        )}
      </section>
      <div className="sticky-actions">
        <span className="muted">{changed.size} valor{changed.size === 1 ? '' : 'es'} cambiado{changed.size === 1 ? '' : 's'}</span>
        <button className="secondary" onClick={onDone}>Cancelar</button>
        <button disabled={!ready} onClick={() => setSigning(true)}>Firmar {mode === 'correct' ? 'corrección' : 'enmienda'}</button>
      </div>
      {signing && (
        <PinDialog title={mode === 'correct' ? 'Firmar corrección' : 'Firmar enmienda'} busy={busy} error={error} onConfirm={submit} onCancel={() => setSigning(false)}>
          <p>Motivo: {reason}</p>
        </PinDialog>
      )}
    </div>
  );
}
