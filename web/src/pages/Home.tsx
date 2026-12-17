import { useEffect, useState } from 'react';
import { api, OfflineError, type Logbook } from '../api';
import { cachedLogbooks, cacheLogbooks } from '../offline';
import { fmtDateTime, go } from '../router';

export function useLogbooks() {
  const [logbooks, setLogbooks] = useState<Logbook[] | null>(null);
  const [fromCache, setFromCache] = useState(false);
  useEffect(() => {
    api<Logbook[]>('/api/logbooks')
      .then(async (l) => {
        setLogbooks(l);
        await cacheLogbooks(l);
      })
      .catch(async (e) => {
        if (!(e instanceof OfflineError)) throw e;
        setLogbooks((await cachedLogbooks()) ?? []);
        setFromCache(true);
      });
  }, []);
  return { logbooks, fromCache };
}

export function Home() {
  const { logbooks, fromCache } = useLogbooks();
  if (!logbooks) return <p className="muted">Cargando bitácoras…</p>;
  const areas = [...new Set(logbooks.map((l) => l.area))];
  return (
    <div>
      {fromCache && <p className="notice">Sin conexión: puedes capturar y se enviará al reconectar.</p>}
      {areas.map((area) => (
        <section key={area}>
          <h2 className="area">{area}</h2>
          <div className="logbooks">
            {logbooks.filter((l) => l.area === area).map((l) => (
              <article key={l.id} className="card logbook" onClick={() => go(`/bitacora/${l.id}`)}>
                <div className="code">{l.code}</div>
                <h3>{l.title}</h3>
                <p className="muted">
                  {l.records} registros
                  {l.last_record_at && ` · último ${fmtDateTime(l.last_record_at)}`}
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    go(`/bitacora/${l.id}/nuevo`);
                  }}
                >
                  + Nuevo registro
                </button>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
