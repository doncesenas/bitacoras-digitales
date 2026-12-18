import { useEffect, useState } from 'react';
import { api, type RecordSummary } from '../api';
import { Verdict } from '../components/TemplateForm';
import { fmtDate, fmtDateTime, go } from '../router';
import { useLogbooks } from './Home';

export function LogbookPage({ id }: { id: string }) {
  const { logbooks } = useLogbooks();
  const [records, setRecords] = useState<RecordSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<RecordSummary[]>(`/api/logbooks/${id}/records`).then(setRecords).catch((e) => setError(e.message));
  }, [id]);
  const lb = logbooks?.find((l) => l.id === id);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="code">{lb?.code}</div>
          <h2>{lb?.title ?? 'Bitácora'}</h2>
          {lb && <p className="muted">Plantilla {lb.template_code} v{lb.template_version} · {lb.definition.standards.join(', ')}</p>}
        </div>
        <button disabled={lb?.obsolete} onClick={() => go(`/bitacora/${id}/nuevo`)}>+ Nuevo registro</button>
      </div>
      {lb?.obsolete && (
        <p className="notice warn">
          Este libro usa una versión anterior del machote. Sus registros se conservan, pero ya no recibe capturas:
          calidad debe abrir un libro nuevo con la versión vigente.
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {records && records.length === 0 && <p className="muted">Todavía no hay registros en esta bitácora.</p>}
      {records && records.length > 0 && (
        <table className="list">
          <thead>
            <tr><th>Folio</th><th>Día</th><th>Analista</th><th>Resultado</th><th>Estado</th><th>Firmas</th></tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <tr key={r.id} onClick={() => go(`/registro/${r.id}`)} className="clickable">
                <td className="mono">{String(r.folio).padStart(3, '0')}</td>
                <td title={fmtDateTime(r.created_at)}>{fmtDate(r.record_day)}</td>
                <td>{r.created_by_name}</td>
                <td><Verdict value={r.complies} /></td>
                <td>
                  {r.sealed ? <span className="badge neutral">Sellado</span> : <span className="badge open">Abierto hoy</span>}
                  {r.changes > 0 && <span className="badge warn">{r.changes} cambio{r.changes > 1 ? 's' : ''}</span>}
                </td>
                <td>{r.signatures.map((s) => `${s.initials} (${s.meaning})`).join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
