import type { RecordData } from '@bitacoras/core';
import { del, get, keys, set } from 'idb-keyval';
import { api, OfflineError, type Logbook } from './api';

/**
 * Capturas hechas sin conexión. Se guardan en el dispositivo (IndexedDB) con la hora en que
 * se capturaron. El PIN nunca se guarda: al reconectar, el analista firma las pendientes.
 */
export interface PendingCapture {
  id: string;
  logbookId: string;
  logbookCode: string;
  data: RecordData;
  deviceTime: string;
}

const PREFIX = 'pending:';

export async function queueCapture(p: PendingCapture) {
  await set(PREFIX + p.id, p);
}

export async function pendingCaptures(): Promise<PendingCapture[]> {
  const ks = (await keys()).filter((k) => String(k).startsWith(PREFIX));
  const items = await Promise.all(ks.map((k) => get<PendingCapture>(k)));
  return items.filter((x): x is PendingCapture => !!x).sort((a, b) => a.deviceTime.localeCompare(b.deviceTime));
}

/** Envía las capturas pendientes. Devuelve cuántas se enviaron y los errores por captura. */
export async function syncPending(pin: string) {
  let sent = 0;
  const errors: { capture: PendingCapture; message: string }[] = [];
  for (const p of await pendingCaptures()) {
    try {
      await api('/api/records', {
        method: 'POST',
        body: { id: p.id, logbookId: p.logbookId, data: p.data, deviceTime: p.deviceTime, pin },
      });
      await del(PREFIX + p.id);
      sent++;
    } catch (e) {
      if (e instanceof OfflineError) throw e;
      errors.push({ capture: p, message: (e as Error).message });
    }
  }
  return { sent, errors };
}

/** Copia local de las bitácoras y plantillas, para poder capturar sin conexión. */
const LOGBOOKS_KEY = 'cache:logbooks';
export async function cachedLogbooks(): Promise<Logbook[] | undefined> {
  return get<Logbook[]>(LOGBOOKS_KEY);
}
export async function cacheLogbooks(l: Logbook[]) {
  await set(LOGBOOKS_KEY, l);
}
