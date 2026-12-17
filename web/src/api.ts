import type { ComputedResult, RecordData, TemplateDef } from '@bitacoras/core';

export interface User {
  id: string;
  name: string;
  initials: string;
  role: 'analista' | 'supervisor' | 'calidad' | 'auditor' | 'admin';
  email: string;
}

export interface Logbook {
  id: string;
  code: string;
  title: string;
  equipment: string | null;
  template_code: string;
  template_version: number;
  template_name: string;
  area: string;
  definition: TemplateDef;
  records: number;
  last_record_at: string | null;
}

export interface Signature {
  role: string;
  name: string;
  initials: string;
  meaning: string;
  at: string;
}

export interface RecordSummary {
  id: string;
  folio: number;
  record_day: string;
  created_at: string;
  complies: boolean | null;
  changes: number;
  sealed: boolean;
  signatures: Signature[];
  created_by_name: string;
  created_by_initials: string;
}

export type StoredComputed = ComputedResult & { flags?: string[] };

export interface RecordVersion {
  version: number;
  kind: 'create' | 'correct' | 'sign' | 'amend';
  data: RecordData | null;
  computed: StoredComputed | null;
  reason: string | null;
  server_time: string;
  device_time: string | null;
  seq: number;
  hash: string;
  prev_hash: string;
  author_name: string;
  author_initials: string;
  author_role: string;
  approver_name: string | null;
}

export interface RecordDetail {
  id: string;
  folio: number;
  record_day: string;
  logbook_id: string;
  logbook_code: string;
  logbook_title: string;
  definition: TemplateDef;
  data: RecordData;
  computed: StoredComputed;
  complies: boolean | null;
  sealed: boolean;
  signatures: Signature[];
  versions: RecordVersion[];
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Error de red: el dispositivo no tiene conexión con el servidor. */
export class OfflineError extends Error {}

const TOKEN_KEY = 'bitacoras.token';
const USER_KEY = 'bitacoras.user';

export const session = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  get user(): User | null {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  },
  save(token: string, user: User) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(session.token ? { authorization: `Bearer ${session.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new OfflineError('Sin conexión con el servidor');
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') {
    session.clear();
    location.hash = '';
    location.reload();
  }
  if (!res.ok) throw new ApiError(res.status, json.error ?? `Error ${res.status}`);
  return json as T;
}
