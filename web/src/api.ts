import type { ComputedResult, RecordData, Role, TemplateDef, ValidationIssue } from '@bitacoras/core';

export interface User {
  id: string;
  name: string;
  initials: string;
  role: Role;
  email: string;
  title?: string | null;
}

export interface Logbook {
  id: string;
  code: string;
  title: string;
  equipment: string | null;
  template_id: string;
  template_code: string;
  template_version: number;
  /** Hay una versión más nueva del machote: el libro ya no recibe capturas. */
  obsolete: boolean;
  area_id: string;
  division: 'laboratorio' | 'muestreo';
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

export interface Area {
  id: string;
  name: string;
  division: 'laboratorio' | 'muestreo';
}

export interface ApprovalStep {
  role: Role;
  meaning: string;
}

export interface TemplateSummary {
  id: string;
  code: string;
  version: number;
  name: string;
  area: string;
  area_id: string | null;
  approved_at: string;
  approved_by_name: string;
  logbooks: number;
}

export interface DraftSummary {
  id: string;
  code: string;
  name: string;
  status: 'borrador' | 'en_revision';
  round: number;
  updated_at: string;
  last_comment: string | null;
  area_name: string;
  created_by_name: string;
  base_version: number | null;
}

export interface TemplateList {
  current: TemplateSummary[];
  drafts: DraftSummary[];
  flow: ApprovalStep[];
  ordered: boolean;
}

export interface OrganizationInfo {
  name: string;
  timezone: string;
  flow: ApprovalStep[];
  ordered: boolean;
  canEdit: boolean;
  changed_at: string | null;
  changed_by_name: string | null;
}

export interface TemplateApproval {
  step: number;
  role: Role;
  meaning: string;
  decision: 'aprobado' | 'rechazado';
  comment: string | null;
  signed_at: string;
  definition_hash: string;
  user_id: string;
  name: string;
  initials: string;
  title: string | null;
}

export interface DraftDetail {
  id: string;
  code: string;
  name: string;
  status: 'borrador' | 'en_revision' | 'publicado' | 'descartado';
  round: number;
  area_id: string;
  area_name: string;
  definition: TemplateDef;
  base_template: string | null;
  published_template: string | null;
  last_comment: string | null;
  created_by: string;
  created_by_name: string;
  created_by_title: string | null;
  hash: string;
  issues: ValidationIssue[];
  flow: ApprovalStep[];
  ordered: boolean;
  approvals: TemplateApproval[];
  nextStep: number | null;
  canSign: boolean;
}

export interface TemplateDetail extends TemplateSummary {
  definition: TemplateDef;
  created_by_name: string | null;
  versions: { id: string; version: number; approved_at: string; approved_by_name: string }[];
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
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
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
