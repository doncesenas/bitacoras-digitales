import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import { computeRecord, type RecordData, type TemplateDef } from '@bitacoras/core';
import bcrypt from 'bcryptjs';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { withTx, type Client, type Pool } from './db.js';

export interface AppOptions {
  pool: Pool;
  jwtSecret: string;
  logger?: boolean;
}

interface AuthUser {
  sub: string;
  org: string;
  role: string;
  name: string;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthUser;
    user: AuthUser;
  }
}

/** Diferencia máxima tolerada entre la hora del dispositivo y la del servidor. */
const DEVICE_CLOCK_TOLERANCE_MS = 60 * 60 * 1000;

const recordDataSchema = z.object({
  fields: z.record(z.union([z.number(), z.string(), z.boolean(), z.null()])),
  tables: z.record(
    z.array(z.object({ rowId: z.string().min(1), values: z.record(z.union([z.number(), z.string(), z.boolean(), z.null()])) })),
  ),
});

const pinSchema = z.string().min(4).max(12);

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function buildApp({ pool, jwtSecret, logger = false }: AppOptions) {
  const app = Fastify({ logger });
  app.register(cors, { origin: true });
  app.register(jwt, { secret: jwtSecret, sign: { expiresIn: '12h' } });

  app.setErrorHandler((err: Error & { code?: string; statusCode?: number }, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: 'Datos no válidos', issues: err.issues });
    // Excepciones lanzadas por los candados de la base de datos (RAISE EXCEPTION).
    if (err.code === 'P0001') return reply.status(409).send({ error: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
    app.log.error(err);
    pool.query(`insert into incidents (kind, detail) values ('error_servidor', $1)`, [String(err.stack ?? err)]).catch(() => {});
    return reply.status(500).send({ error: 'Error interno; quedó registrado como incidente' });
  });

  const auth = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.status(401).send({ error: 'Sesión no válida' });
    }
  };

  /** Firma electrónica: vuelve a pedir el PIN del usuario en cada acción que firma. */
  async function checkPin(c: Client | Pool, userId: string, pin: string) {
    const u = (await c.query('select pin_hash, active from users where id = $1', [userId])).rows[0];
    if (!u || !u.active || !(await bcrypt.compare(pin, u.pin_hash))) throw new HttpError(403, 'PIN incorrecto');
  }

  async function loadRecordTemplate(c: Client | Pool, org: string, recordId: string) {
    const row = (await c.query(
      `select r.id, t.definition from records r join logbooks l on l.id = r.logbook_id join templates t on t.id = l.template_id
        where r.id = $1 and r.org_id = $2`,
      [recordId, org],
    )).rows[0];
    if (!row) throw new HttpError(404, 'Registro no encontrado');
    return row.definition as TemplateDef;
  }

  function compute(template: TemplateDef, data: RecordData, deviceTime?: string | null) {
    const result = computeRecord(template, data);
    const flags: string[] = [];
    if (deviceTime) {
      const diff = Math.abs(Date.parse(deviceTime) - Date.now());
      if (Number.isFinite(diff) && diff > DEVICE_CLOCK_TOLERANCE_MS)
        flags.push('La hora del dispositivo difiere más de 1 hora de la del servidor (captura sin internet)');
    }
    return { ...result, flags };
  }

  // ---------------------------------------------------------------- sesión

  app.post('/api/login', async (req) => {
    const body = z.object({ email: z.string().email(), pin: pinSchema }).parse(req.body);
    const u = (await pool.query('select * from users where lower(email) = lower($1) and active', [body.email])).rows[0];
    if (!u || !(await bcrypt.compare(body.pin, u.pin_hash))) throw new HttpError(401, 'Correo o PIN incorrecto');
    const token = app.jwt.sign({ sub: u.id, org: u.org_id, role: u.role, name: u.name });
    return { token, user: { id: u.id, name: u.name, initials: u.initials, role: u.role, email: u.email } };
  });

  app.get('/api/me', { preHandler: auth }, async (req) => {
    const u = (await pool.query(
      `select u.id, u.name, u.initials, u.role, u.email, o.name as org_name, o.timezone, org_today(o.id) as today
         from users u join organizations o on o.id = u.org_id where u.id = $1`,
      [req.user.sub],
    )).rows[0];
    return u;
  });

  // ---------------------------------------------------------------- bitácoras

  app.get('/api/logbooks', { preHandler: auth }, async (req) => {
    const { rows } = await pool.query(
      `select l.id, l.code, l.title, l.equipment, t.code as template_code, t.version as template_version,
              t.name as template_name, t.area, t.definition,
              (select count(*) from records r where r.logbook_id = l.id)::int as records,
              (select max(created_at) from records r where r.logbook_id = l.id) as last_record_at
         from logbooks l join templates t on t.id = l.template_id
        where l.org_id = $1 order by t.area, l.code`,
      [req.user.org],
    );
    return rows;
  });

  app.get('/api/logbooks/:id/records', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { rows } = await pool.query(
      `select rc.id, rc.folio, rc.record_day, rc.created_at, rc.complies, rc.changes, rc.sealed, rc.signatures,
              rc.data_version, rc.data_kind, u.name as created_by_name, u.initials as created_by_initials
         from record_current rc join users u on u.id = rc.created_by
        where rc.logbook_id = $1 and rc.org_id = $2 order by rc.folio desc limit 200`,
      [id, req.user.org],
    );
    return rows;
  });

  // ---------------------------------------------------------------- registros

  /** Captura nueva. El id lo genera el dispositivo: reenviar la misma captura no la duplica. */
  app.post('/api/records', { preHandler: auth }, async (req, reply) => {
    const body = z
      .object({
        id: z.string().uuid(),
        logbookId: z.string().uuid(),
        data: recordDataSchema,
        deviceTime: z.string().datetime().optional(),
        pin: pinSchema,
      })
      .parse(req.body);

    return withTx(pool, async (c) => {
      const already = (await c.query('select id, folio from records where id = $1 and org_id = $2', [body.id, req.user.org])).rows[0];
      if (already) return reply.status(200).send({ id: already.id, folio: already.folio, duplicate: true });

      await checkPin(c, req.user.sub, body.pin);
      const lb = (await c.query(
        `select l.id, t.definition from logbooks l join templates t on t.id = l.template_id where l.id = $1 and l.org_id = $2`,
        [body.logbookId, req.user.org],
      )).rows[0];
      if (!lb) throw new HttpError(404, 'Bitácora no encontrada');
      if (!['analista', 'supervisor', 'calidad'].includes(req.user.role)) throw new HttpError(403, 'Tu rol no puede capturar');

      const computed = compute(lb.definition, body.data, body.deviceTime);
      const rec = (await c.query(
        `insert into records (id, org_id, logbook_id, folio, record_day, created_by) values ($1,$2,$3,0,current_date,$4)
         returning id, folio, record_day`,
        [body.id, req.user.org, body.logbookId, req.user.sub],
      )).rows[0];
      const v = (await c.query(
        `insert into record_versions (org_id, record_id, version, kind, data, computed, author_id, device_time, seq, prev_hash, hash)
         values ($1,$2,0,'create',$3,$4,$5,$6,0,'','') returning version, hash, server_time`,
        [req.user.org, rec.id, body.data, computed, req.user.sub, body.deviceTime ?? null],
      )).rows[0];
      return reply.status(201).send({ ...rec, version: v.version, hash: v.hash, computed });
    });
  });

  app.get('/api/records/:id', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const current = (await pool.query(
      `select rc.*, l.code as logbook_code, l.title as logbook_title, t.definition
         from record_current rc join logbooks l on l.id = rc.logbook_id join templates t on t.id = l.template_id
        where rc.id = $1 and rc.org_id = $2`,
      [id, req.user.org],
    )).rows[0];
    if (!current) throw new HttpError(404, 'Registro no encontrado');
    const versions = (await pool.query(
      `select v.version, v.kind, v.data, v.computed, v.reason, v.server_time, v.device_time, v.seq, v.hash, v.prev_hash,
              a.name as author_name, a.initials as author_initials, a.role as author_role,
              p.name as approver_name
         from record_versions v join users a on a.id = v.author_id left join users p on p.id = v.approver_id
        where v.record_id = $1 order by v.version`,
      [id],
    )).rows;
    return { ...current, versions };
  });

  /** Corrección del mismo día: guarda una versión nueva con motivo; la anterior sigue visible. */
  app.post('/api/records/:id/corrections', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ data: recordDataSchema, reason: z.string().trim().min(3), pin: pinSchema }).parse(req.body);
    return withTx(pool, async (c) => {
      await checkPin(c, req.user.sub, body.pin);
      const template = await loadRecordTemplate(c, req.user.org, id);
      const computed = compute(template, body.data);
      const v = (await c.query(
        `insert into record_versions (org_id, record_id, version, kind, data, computed, reason, author_id, seq, prev_hash, hash)
         values ($1,$2,0,'correct',$3,$4,$5,$6,0,'','') returning version, hash, server_time`,
        [req.user.org, id, body.data, computed, body.reason, req.user.sub],
      )).rows[0];
      return { ...v, computed };
    });
  });

  /** Firma de captura o de revisión. No cambia datos; firma la versión vigente. */
  app.post('/api/records/:id/signatures', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ meaning: z.enum(['Realizó', 'Revisó', 'Aprobó']), pin: pinSchema }).parse(req.body);
    if (body.meaning !== 'Realizó' && !['supervisor', 'calidad'].includes(req.user.role))
      throw new HttpError(403, 'Solo un supervisor o calidad puede revisar o aprobar');
    return withTx(pool, async (c) => {
      await checkPin(c, req.user.sub, body.pin);
      await loadRecordTemplate(c, req.user.org, id);
      return (await c.query(
        `insert into record_versions (org_id, record_id, version, kind, reason, author_id, seq, prev_hash, hash)
         values ($1,$2,0,'sign',$3,$4,0,'','') returning version, hash, server_time`,
        [req.user.org, id, body.meaning, req.user.sub],
      )).rows[0];
    });
  });

  /**
   * Enmienda de un registro sellado. La captura quien la solicita y la aprueba en el mismo
   * momento un supervisor o responsable de calidad con su propio PIN.
   */
  app.post('/api/records/:id/amendments', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        data: recordDataSchema,
        reason: z.string().trim().min(10),
        pin: pinSchema,
        approverEmail: z.string().email(),
        approverPin: pinSchema,
      })
      .parse(req.body);
    return withTx(pool, async (c) => {
      await checkPin(c, req.user.sub, body.pin);
      const approver = (await c.query('select id from users where lower(email) = lower($1) and org_id = $2', [body.approverEmail, req.user.org])).rows[0];
      if (!approver) throw new HttpError(403, 'Aprobador no encontrado');
      await checkPin(c, approver.id, body.approverPin);
      const template = await loadRecordTemplate(c, req.user.org, id);
      const computed = compute(template, body.data);
      const v = (await c.query(
        `insert into record_versions (org_id, record_id, version, kind, data, computed, reason, author_id, approver_id, seq, prev_hash, hash)
         values ($1,$2,0,'amend',$3,$4,$5,$6,$7,0,'','') returning version, hash, server_time`,
        [req.user.org, id, body.data, computed, body.reason, req.user.sub, approver.id],
      )).rows[0];
      return { ...v, computed };
    });
  });

  // ---------------------------------------------------------------- búsqueda e integridad

  /** Busca en todas las bitácoras: ID de muestra, reactivo, lote, analista, fechas. */
  app.get('/api/search', { preHandler: auth }, async (req) => {
    const q = z
      .object({
        q: z.string().trim().optional(),
        from: z.string().date().optional(),
        to: z.string().date().optional(),
        logbookId: z.string().uuid().optional(),
        complies: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);
    const { rows } = await pool.query(
      `select rc.id, rc.folio, rc.record_day, rc.complies, rc.changes, rc.sealed,
              l.id as logbook_id, l.code as logbook_code, l.title as logbook_title, u.name as created_by_name
         from record_current rc join logbooks l on l.id = rc.logbook_id join users u on u.id = rc.created_by
        where rc.org_id = $1
          and ($2::text is null or rc.data::text ilike '%' || $2 || '%' or l.code ilike '%' || $2 || '%'
               or l.title ilike '%' || $2 || '%' or u.name ilike '%' || $2 || '%')
          and ($3::date is null or rc.record_day >= $3)
          and ($4::date is null or rc.record_day <= $4)
          and ($5::uuid is null or rc.logbook_id = $5)
          and ($6::boolean is null or rc.complies = $6)
        order by rc.record_day desc, rc.created_at desc limit 200`,
      [req.user.org, q.q || null, q.from ?? null, q.to ?? null, q.logbookId ?? null, q.complies ?? null],
    );
    return rows;
  });

  app.get('/api/integrity', { preHandler: auth }, async (req) => {
    const r = (await pool.query('select * from verify_chain($1)', [req.user.org])).rows[0];
    const seals = (await pool.query(
      `select day, upto_seq, root_hash, sealed_at from seals where org_id = $1 order by day desc limit 30`,
      [req.user.org],
    )).rows;
    return { ...r, seals };
  });

  app.post('/api/seal', { preHandler: auth }, async (req) => {
    if (!['supervisor', 'calidad', 'admin'].includes(req.user.role)) throw new HttpError(403, 'Sin permiso');
    const sealed = (await pool.query('select seal_pending($1) as n', [req.user.org])).rows[0].n as number;
    return { sealed };
  });

  app.get('/api/health', async () => ({ ok: true }));

  return app;
}

/** Sella los días terminados de todos los laboratorios. Se ejecuta periódicamente. */
export async function sealAllPending(pool: Pool) {
  const orgs = (await pool.query('select id from organizations')).rows;
  let n = 0;
  for (const o of orgs) n += (await pool.query('select seal_pending($1) as n', [o.id])).rows[0].n;
  return n;
}
