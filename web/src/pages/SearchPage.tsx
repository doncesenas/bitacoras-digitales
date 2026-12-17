import { useState } from 'react';
import { api } from '../api';
import { Verdict } from '../components/TemplateForm';
import { fmtDate, go } from '../router';

interface Hit {
  id: string;
  folio: number;
  record_day: string;
  complies: boolean | null;
  changes: number;
  sealed: boolean;
  logbook_code: string;
  logbook_title: string;
  created_by_name: string;
}

export function SearchPage() {
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [complies, setComplies] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (complies) p.set('complies', complies);
    try {
      setHits(await api<Hit[]>(`/api/search?${p}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div>
      <h2>Buscar en todas las bitácoras</h2>
      <form className="card search" onSubmit={(e) => { e.preventDefault(); search(); }}>
        <label className="field grow">
          <span className="label">ID de muestra, reactivo, lote, analista o bitácora</span>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej. 89822-1, EHS-BAN-008, Diclorometano" />
        </label>
        <label className="field"><span className="label">Desde</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span className="label">Hasta</span><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="field">
          <span className="label">Resultado</span>
          <select className="input" value={complies} onChange={(e) => setComplies(e.target.value)}>
            <option value="">Todos</option><option value="true">Cumple</option><option value="false">No cumple</option>
          </select>
        </label>
        <button type="submit">Buscar</button>
      </form>
      {error && <p className="error">{error}</p>}
      {hits && hits.length === 0 && <p className="muted">Sin resultados.</p>}
      {hits && hits.length > 0 && (
        <table className="list">
          <thead><tr><th>Bitácora</th><th>Folio</th><th>Día</th><th>Analista</th><th>Resultado</th><th>Estado</th></tr></thead>
          <tbody>
            {hits.map((h) => (
              <tr key={h.id} className="clickable" onClick={() => go(`/registro/${h.id}`)}>
                <td><span className="mono">{h.logbook_code}</span> {h.logbook_title}</td>
                <td className="mono">{String(h.folio).padStart(3, '0')}</td>
                <td>{fmtDate(h.record_day)}</td>
                <td>{h.created_by_name}</td>
                <td><Verdict value={h.complies} /></td>
                <td>{h.sealed ? 'Sellado' : 'Abierto'}{h.changes > 0 ? ` · ${h.changes} cambio(s)` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
