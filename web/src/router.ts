import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'logbook'; id: string }
  | { name: 'new'; logbookId: string }
  | { name: 'record'; id: string }
  | { name: 'search' }
  | { name: 'integrity' }
  | { name: 'templates' }
  | { name: 'organization' }
  | { name: 'template'; id: string }
  | { name: 'draft'; id: string };

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'bitacora' && parts[1] && parts[2] === 'nuevo') return { name: 'new', logbookId: parts[1] };
  if (parts[0] === 'bitacora' && parts[1]) return { name: 'logbook', id: parts[1] };
  if (parts[0] === 'registro' && parts[1]) return { name: 'record', id: parts[1] };
  if (parts[0] === 'machotes' && parts[1] === 'borrador' && parts[2]) return { name: 'draft', id: parts[2] };
  if (parts[0] === 'machotes' && parts[1]) return { name: 'template', id: parts[1] };
  if (parts[0] === 'machotes') return { name: 'templates' };
  if (parts[0] === 'organizacion') return { name: 'organization' };
  if (parts[0] === 'buscar') return { name: 'search' };
  if (parts[0] === 'integridad') return { name: 'integrity' };
  return { name: 'home' };
}

export function go(path: string) {
  location.hash = path;
}

export function useRoute() {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parse(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

export const fmtDate = (s: string) =>
  new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString('es-MX', { year: 'numeric', month: '2-digit', day: '2-digit' });
export const fmtDateTime = (s: string) =>
  new Date(s).toLocaleString('es-MX', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
