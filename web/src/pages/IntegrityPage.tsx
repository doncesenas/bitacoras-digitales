import { useState } from 'react';
import { api, session } from '../api';
import { can, SEAL_ROLES } from '../roles';
import { fmtDate, fmtDateTime } from '../router';

interface Integrity {
  checked: string;
  seals_checked: string;
  ok: boolean;
  broken_seq: string | null;
  problem: string | null;
  seals: { day: string; upto_seq: string; root_hash: string; sealed_at: string }[];
}

export function IntegrityPage() {
  const [r, setR] = useState<Integrity | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sealMsg, setSealMsg] = useState<string | null>(null);
  const canSeal = can(session.user!.role, SEAL_ROLES);

  const verify = async () => {
    setBusy(true);
    try {
      setR(await api<Integrity>('/api/integrity'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h2>Integridad de los registros</h2>
      <p className="muted">
        Cada captura, corrección, firma y enmienda lleva la huella de la anterior. Si alguien alterara un dato
        directamente en la base de datos, la cadena se rompe en ese punto y aquí se ve.
      </p>
      <div className="actions">
        <button onClick={verify} disabled={busy}>{busy ? 'Verificando…' : 'Verificar integridad'}</button>
        {canSeal && (
          <button className="secondary" onClick={async () => {
            const s = await api<{ sealed: number }>('/api/seal', { method: 'POST' });
            setSealMsg(s.sealed ? `Se sellaron ${s.sealed} día(s) terminados.` : 'No hay días terminados pendientes de sellar.');
          }}>Sellar días terminados</button>
        )}
      </div>
      {sealMsg && <p className="notice">{sealMsg}</p>}
      {error && <p className="error">{error}</p>}
      {r && (
        <section className={`card verdict-card ${r.ok ? 'ok' : 'fail'}`}>
          {r.ok ? (
            <p><strong>Cadena íntegra.</strong> Se verificaron {r.checked} movimientos y {r.seals_checked} sellos diarios.</p>
          ) : (
            <p><strong>Cadena rota en la posición {r.broken_seq}.</strong> {r.problem}</p>
          )}
        </section>
      )}
      {r && r.seals.length > 0 && (
        <table className="list">
          <thead><tr><th>Día sellado</th><th>Hasta movimiento</th><th>Huella del día</th><th>Sellado</th></tr></thead>
          <tbody>
            {r.seals.map((s) => (
              <tr key={s.day}>
                <td>{fmtDate(s.day.slice(0, 10))}</td>
                <td className="mono">#{s.upto_seq}</td>
                <td className="mono" title={s.root_hash}>{s.root_hash.slice(0, 16)}…</td>
                <td>{fmtDateTime(s.sealed_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
