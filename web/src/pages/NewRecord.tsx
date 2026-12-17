import { computeRecord, emptyRecord, type RecordData } from '@bitacoras/core';
import { useMemo, useState } from 'react';
import { api, OfflineError } from '../api';
import { PinDialog } from '../components/PinDialog';
import { cleanData, TemplateForm, Verdict } from '../components/TemplateForm';
import { queueCapture } from '../offline';
import { go } from '../router';
import { useLogbooks } from './Home';

export function NewRecord({ logbookId, onQueued }: { logbookId: string; onQueued: () => void }) {
  const { logbooks } = useLogbooks();
  const lb = logbooks?.find((l) => l.id === logbookId);
  if (!logbooks) return <p className="muted">Cargando…</p>;
  if (!lb) return <p className="error">Bitácora no encontrada.</p>;
  return <Editor key={lb.id} logbookId={lb.id} code={lb.code} title={lb.title} template={lb.definition} onQueued={onQueued} />;
}

function Editor({ logbookId, code, title, template, onQueued }: {
  logbookId: string; code: string; title: string; template: import('@bitacoras/core').TemplateDef; onQueued: () => void;
}) {
  const [data, setData] = useState<RecordData>(() => {
    const d = emptyRecord(template);
    if ('fecha' in d.fields) d.fields.fecha = new Date().toLocaleDateString('en-CA');
    return d;
  });
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  // El id se genera aquí: si la captura se reenvía, el servidor no la duplica.
  const [id] = useState(() => crypto.randomUUID());
  const [deviceTime] = useState(() => new Date().toISOString());

  const computed = useMemo(() => computeRecord(template, data), [template, data]);

  const save = async (pin: string) => {
    setBusy(true);
    setError(null);
    const clean = cleanData(template, data);
    try {
      const r = await api<{ id: string }>('/api/records', { method: 'POST', body: { id, logbookId, data: clean, deviceTime, pin } });
      go(`/registro/${r.id}`);
    } catch (e) {
      if (e instanceof OfflineError) {
        await queueCapture({ id, logbookId, logbookCode: code, data: clean, deviceTime });
        onQueued();
        alertQueued();
        go(`/bitacora/${logbookId}`);
      } else {
        setError((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="code">{code} · nuevo registro</div>
          <h2>{title}</h2>
        </div>
        <Verdict value={computed.complies} />
      </div>
      <TemplateForm template={template} data={data} computed={computed} onChange={setData} showErrors={showErrors} />
      <div className="sticky-actions">
        {computed.errors.length > 0 && (
          <span className="muted">{computed.errors.length} dato{computed.errors.length > 1 ? 's' : ''} por completar</span>
        )}
        <button className="secondary" onClick={() => history.back()}>Cancelar</button>
        <button
          onClick={() => {
            setShowErrors(true);
            setSigning(true);
          }}
        >
          Guardar y firmar
        </button>
      </div>
      {signing && (
        <PinDialog title="Firmar captura" busy={busy} error={error} onConfirm={save} onCancel={() => setSigning(false)}>
          <p>Al firmar, este registro queda a tu nombre con la hora del servidor. Podrás corregirlo hoy indicando el motivo; mañana quedará sellado.</p>
          {computed.errors.length > 0 && <p className="warn-text">Hay {computed.errors.length} datos sin completar. Se guardará como incompleto.</p>}
        </PinDialog>
      )}
    </div>
  );
}

function alertQueued() {
  window.dispatchEvent(new CustomEvent('toast', { detail: 'Sin conexión: la captura se guardó en este dispositivo. Fírmala al reconectar.' }));
}
