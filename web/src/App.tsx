import { useCallback, useEffect, useState } from 'react';
import { OfflineError, session, type User } from './api';
import { PinDialog } from './components/PinDialog';
import { pendingCaptures, syncPending, type PendingCapture } from './offline';
import { Home } from './pages/Home';
import { IntegrityPage } from './pages/IntegrityPage';
import { LogbookPage } from './pages/LogbookPage';
import { Login } from './pages/Login';
import { NewRecord } from './pages/NewRecord';
import { RecordPage } from './pages/RecordPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { SearchPage } from './pages/SearchPage';
import { DraftPage, TemplateDetailPage, TemplatesPage } from './pages/TemplatesPage';
import { can, ROLE_LABEL, TEMPLATE_VIEW_ROLES } from './roles';
import { fmtDateTime, go, useOnline, useRoute } from './router';


export function App() {
  const [user, setUser] = useState<User | null>(session.user);
  const route = useRoute();
  const online = useOnline();
  const [pending, setPending] = useState<PendingCapture[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refreshPending = useCallback(() => { pendingCaptures().then(setPending); }, []);
  useEffect(refreshPending, [refreshPending, route]);
  useEffect(() => {
    const on = (e: Event) => {
      setToast((e as CustomEvent<string>).detail);
      setTimeout(() => setToast(null), 6000);
    };
    window.addEventListener('toast', on);
    return () => window.removeEventListener('toast', on);
  }, []);

  if (!user) return <Login onLogin={setUser} />;

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/"><img src="/icon.svg" alt="" width={28} height={28} /> Bitácoras</a>
        <nav>
          <a href="#/" className={route.name === 'home' ? 'active' : ''}>Bitácoras</a>
          {can(user.role, TEMPLATE_VIEW_ROLES) && (
            <a href="#/machotes" className={['templates', 'template', 'draft'].includes(route.name) ? 'active' : ''}>Machotes</a>
          )}
          {can(user.role, TEMPLATE_VIEW_ROLES) && (
            <a href="#/organizacion" className={route.name === 'organization' ? 'active' : ''}>Organización</a>
          )}
          <a href="#/buscar" className={route.name === 'search' ? 'active' : ''}>Buscar</a>
          <a href="#/integridad" className={route.name === 'integrity' ? 'active' : ''}>Integridad</a>
        </nav>
        <div className="who">
          <span className={`dot ${online ? 'on' : 'off'}`} title={online ? 'En línea' : 'Sin conexión'} />
          <span title={user.title ?? ROLE_LABEL[user.role]}>{user.name} · {user.title || ROLE_LABEL[user.role]}</span>
          <button className="link" onClick={() => { session.clear(); setUser(null); go('/'); }}>Salir</button>
        </div>
      </header>

      {pending.length > 0 && (
        <div className="pending-bar">
          <span>
            {pending.length} captura{pending.length > 1 ? 's' : ''} guardada{pending.length > 1 ? 's' : ''} en este dispositivo
            ({pending.map((p) => `${p.logbookCode} ${fmtDateTime(p.deviceTime)}`).join('; ')})
          </span>
          <button onClick={() => setSyncing(true)} disabled={!online}>{online ? 'Firmar y enviar' : 'Esperando conexión'}</button>
        </div>
      )}
      {syncing && (
        <PinDialog
          title="Enviar capturas pendientes"
          confirmLabel="Firmar y enviar"
          error={syncError}
          onCancel={() => { setSyncing(false); setSyncError(null); }}
          onConfirm={async (pin) => {
            try {
              const r = await syncPending(pin);
              refreshPending();
              if (r.errors.length) setSyncError(r.errors.map((e) => `${e.capture.logbookCode}: ${e.message}`).join(' · '));
              else { setSyncing(false); setToast(`Se enviaron ${r.sent} captura(s).`); }
            } catch (e) {
              setSyncError(e instanceof OfflineError ? 'Todavía no hay conexión con el servidor.' : (e as Error).message);
            }
          }}
        >
          <p>Se firmarán con tu nombre. Cada captura conserva la hora en que la hiciste en el dispositivo.</p>
        </PinDialog>
      )}

      <main>
        {route.name === 'home' && <Home />}
        {route.name === 'logbook' && <LogbookPage id={route.id} />}
        {route.name === 'new' && <NewRecord logbookId={route.logbookId} onQueued={refreshPending} />}
        {route.name === 'record' && <RecordPage id={route.id} />}
        {route.name === 'search' && <SearchPage />}
        {route.name === 'integrity' && <IntegrityPage />}
        {route.name === 'templates' && <TemplatesPage />}
        {route.name === 'organization' && <OrganizationPage />}
        {route.name === 'template' && <TemplateDetailPage id={route.id} />}
        {route.name === 'draft' && <DraftPage key={route.id} id={route.id} />}
      </main>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
