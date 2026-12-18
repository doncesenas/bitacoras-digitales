import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import { computeRecord, type RecordData, type TemplateDef } from '@bitacoras/core';
import bcrypt from 'bcryptjs';
import Fastify from 'fastify';
import { z } from 'zod';
import { canSeeArea, CAPTURE_ROLES, loadActor, REVIEW_ROLES, SEAL_ROLES, visibleAreaIds, type Actor } from './access.js';
import { withTx, type Client, type Pool } from './db.js';
import { authHook, checkPin, HttpError, requireRole } from './http.js';
import { organizationRoutes } from './routes/organization.js';
import { templateRoutes } from './routes/templates.js';

export { HttpError } from './http.js';

export interface AppOptions {
  pool: Pool;
  jwtSecret: string;
  logger?: boolean;
}

/** Diferencia máxima tolerada entre la hora del dispositivo y la del servidor. */
const DEVICE_CLOCK_TOLERANCE_MS = 60 * 60 * 1000;

const valueSchema = z.union([z.number(), z.string().max(2000), z.boolean(), z.null()]);
export const recordDataSchema = z.object({
  fields: z.record(z.string(), valueSchema),
  tables: z.record(
    z.string(),
    z.array(z.object({ rowId: z.string().min(1).max(64), values: z.record(z.string(), valueSchema) })).max(500),
  ),
});

export const pinSchema = z.string().min(4).max(12);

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

  const auth = authHook(pool);

  /** Carga un registro con su machote, y verifica que el usuario pueda ver su área. */
  async function loadRecord(c: Client | Pool, actor: Actor, recordId: string) {
    const row = (await c.query(
      `select r.id, l.area_id, t.definition from records r join logbooks l on l.id = r.logbook_id join templates t on t.id = l.template_id
        where r.id = $1 and r.org_id = $2`,
      [recordId, actor.org],
    )).rows[0];
    if (!row || !(await canSeeArea(c, actor, row.area_id))) throw new HttpError(404, 'Registro no encontrado');
    return { template: row.definition as TemplateDef, areaId: row.area_id as string };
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
    const body = z.object({ email: z.email(), pin: pinSchema }).parse(req.body);
    const u = (await pool.query('select * from users where lower(email) = lower($1) and active', [body.email])).rows[0];
    if (!u || !(await bcrypt.compare(body.pin, u.pin_hash))) throw new HttpError(401, 'Correo o PIN incorrecto');
    const token = app.jwt.sign({ sub: u.id });
    return { token, user: { id: u.id, name: u.name, initials: u.initials, role: u.role, email: u.email, title: u.title } };
  });

  app.get('/api/me', { preHandler: auth }, async (req) => {
    return (await pool.query(
      `select u.id, u.name, u.initials, u.role, u.email, u.title, u.division, a.name as area_name, a.division as area_division,
              o.name as org_name, o.timezone, org_today(o.id) as today, o.settings
         from users u join organizations o on o.id = u.org_id left join areas a on a.id = u.area_id where u.id = $1`,
      [req.actor.id],
    )).rows[0];
  });

  app.get('/api/areas', { preHandler: auth }, async (req) => {
    const visible = await visibleAreaIds(pool, req.actor);
    return (await pool.query(
      `select id, name, division from areas where org_id = $1 and id = any($2) order by division, name`,
      [req.actor.org, visible],
    )).rows;
  });

  // ---------------------------------------------------------------- bitácoras

  app.get('/api/logbooks', { preHandler: auth }, async (req) => {
    const visible = await visibleAreaIds(pool, req.actor);
    const { rows } = await pool.query(
      `select l.id, l.code, l.title, l.equipment, l.area_id, a.name as area, a.division,
              t.id as template_id, t.code as template_code, t.version as template_version, t.name as template_name, t.definition,
              (t.version < (select max(version) from templates x where x.org_id = t.org_id and x.code = t.code)) as obsolete,
              (select count(*) from records r where r.logbook_id = l.id)::int as records,
              (select max(created_at) from records r where r.logbook_id = l.id) as last_record_at
         from logbooks l join templates t on t.id = l.template_id join areas a on a.id = l.area_id
        where l.org_id = $1 and l.area_id = any($2) order by a.division, a.name, l.code`,
      [req.actor.org, visible],
    );
    return rows;
  });

  app.get('/api/logbooks/:id/records', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const lb = (await pool.query('select area_id from logbooks where id = $1 and org_id = $2', [id, req.actor.org])).rows[0];
    if (!lb || !(await canSeeArea(pool, req.actor, lb.area_id))) throw new HttpError(404, 'Bitácora no encontrada');
    const { rows } = await pool.query(
      `select rc.id, rc.folio, rc.record_day, rc.created_at, rc.complies, rc.changes, rc.sealed, rc.signatures,
              rc.data_version, rc.data_kind, u.name as created_by_name, u.initials as created_by_initials
         from record_current rc join users u on u.id = rc.created_by
        where rc.logbook_id = $1 order by rc.folio desc limit 200`,
      [id],
    );
    return rows;
  });

  // ---------------------------------------------------------------- registros

  /** Captura nueva. El id lo genera el dispositivo: reenviar la misma captura no la duplica. */
  app.post('/api/records', { preHandler: auth }, async (req, reply) => {
    const body = z
      .object({ id: z.uuid(), logbookId: z.uuid(), data: recordDataSchema, deviceTime: z.iso.datetime().optional(), pin: pinSchema })
      .parse(req.body);
    const actor = req.actor;

    const findExisting = async () =>
      (await pool.query('select id, folio from records where id = $1 and org_id = $2', [body.id, actor.org])).rows[0] as
        | { id: string; folio: number }
        | undefined;
    const already = await findExisting();
    if (already) return reply.status(200).send({ ...already, duplicate: true });

    // La respuesta se envía hasta que la base confirmó (commit): nunca se dice "guardado" antes.
    let created;
    try {
      created = await withTx(pool, async (c) => {
        requireRole(actor, CAPTURE_ROLES, 'Tu puesto no puede capturar');
        await checkPin(c, actor.id, body.pin);
        const lb = (await c.query(
          `select l.id, l.area_id, t.definition,
                  (t.version < (select max(version) from templates x where x.org_id = t.org_id and x.code = t.code)) as obsolete
             from logbooks l join templates t on t.id = l.template_id where l.id = $1 and l.org_id = $2`,
          [body.logbookId, actor.org],
        )).rows[0];
        if (!lb || !(await canSeeArea(c, actor, lb.area_id))) throw new HttpError(404, 'Bitácora no encontrada');
        // 17025 8.3.2 f): evitar el uso de documentos obsoletos.
        if (lb.obsolete)
          throw new HttpError(409, 'Esta bitácora usa una versión obsoleta del machote. Calidad debe abrir un libro nuevo con la versión vigente.');

        const computed = compute(lb.definition, body.data, body.deviceTime);
        const rec = (await c.query(
          `insert into records (id, org_id, logbook_id, folio, record_day, created_by) values ($1,$2,$3,0,current_date,$4)
           returning id, folio, record_day`,
          [body.id, actor.org, body.logbookId, actor.id],
        )).rows[0];
        const v = (await c.query(
          `insert into record_versions (org_id, record_id, version, kind, data, computed, author_id, device_time, seq, prev_hash, hash)
           values ($1,$2,0,'create',$3,$4,$5,$6,0,'','') returning version, hash, server_time`,
          [actor.org, rec.id, body.data, computed, actor.id, body.deviceTime ?? null],
        )).rows[0];
        return { ...rec, version: v.version, hash: v.hash, computed };
      });
    } catch (e) {
      // Dos reenvíos simultáneos de la misma captura: el segundo choca con el primero y no la duplica.
      const dup = (e as { code?: string }).code === '23505' ? await findExisting() : undefined;
      if (dup) return reply.status(200).send({ ...dup, duplicate: true });
      throw e;
    }
    return reply.status(201).send(created);
  });

  app.get('/api/records/:id', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    await loadRecord(pool, req.actor, id);
    const current = (await pool.query(
      `select rc.*, l.code as logbook_code, l.title as logbook_title, t.definition, t.version as template_version
         from record_current rc join logbooks l on l.id = rc.logbook_id join templates t on t.id = l.template_id
        where rc.id = $1`,
      [id],
    )).rows[0];
    const versions = (await pool.query(
      `select v.version, v.kind, v.data, v.computed, v.reason, v.server_time, v.device_time, v.seq, v.hash, v.prev_hash,
              a.name as author_name, a.initials as author_initials, a.role as author_role, a.title as author_title,
              p.name as approver_name
         from record_versions v join users a on a.id = v.author_id left join users p on p.id = v.approver_id
        where v.record_id = $1 order by v.version`,
      [id],
    )).rows;
    return { ...current, versions };
  });

  /** Corrección del mismo día: guarda una versión nueva con motivo; la anterior sigue visible. */
  app.post('/api/records/:id/corrections', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = z.object({ data: recordDataSchema, reason: z.string().trim().min(3), pin: pinSchema }).parse(req.body);
    requireRole(req.actor, CAPTURE_ROLES, 'Tu puesto no puede corregir registros');
    return withTx(pool, async (c) => {
      await checkPin(c, req.actor.id, body.pin);
      const { template } = await loadRecord(c, req.actor, id);
      const computed = compute(template, body.data);
      const v = (await c.query(
        `insert into record_versions (org_id, record_id, version, kind, data, computed, reason, author_id, seq, prev_hash, hash)
         values ($1,$2,0,'correct',$3,$4,$5,$6,0,'','') returning version, hash, server_time`,
        [req.actor.org, id, body.data, computed, body.reason, req.actor.id],
      )).rows[0];
      return { ...v, computed };
    });
  });

  /** Firma de realización o de revisión. No cambia datos; firma la versión vigente. */
  app.post('/api/records/:id/signatures', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = z.object({ meaning: z.enum(['Realizó', 'Revisó', 'Aprobó']), pin: pinSchema }).parse(req.body);
    if (body.meaning === 'Realizó') requireRole(req.actor, CAPTURE_ROLES);
    else requireRole(req.actor, REVIEW_ROLES, 'Solo gerencia de área, calidad o jefatura puede revisar o aprobar');
    return withTx(pool, async (c) => {
      await checkPin(c, req.actor.id, body.pin);
      await loadRecord(c, req.actor, id);
      return (await c.query(
        `insert into record_versions (org_id, record_id, version, kind, reason, author_id, seq, prev_hash, hash)
         values ($1,$2,0,'sign',$3,$4,0,'','') returning version, hash, server_time`,
        [req.actor.org, id, body.meaning, req.actor.id],
      )).rows[0];
    });
  });

  /**
   * Enmienda de un registro sellado. La captura quien la solicita y la aprueba en el mismo
   * momento un gerente de área, calidad o jefatura con su propio PIN, y con esa área a su cargo.
   */
  app.post('/api/records/:id/amendments', { preHandler: auth }, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = z
      .object({ data: recordDataSchema, reason: z.string().trim().min(10), pin: pinSchema, approverEmail: z.email(), approverPin: pinSchema })
      .parse(req.body);
    requireRole(req.actor, CAPTURE_ROLES, 'Tu puesto no puede solicitar enmiendas');
    return withTx(pool, async (c) => {
      await checkPin(c, req.actor.id, body.pin);
      const { template, areaId } = await loadRecord(c, req.actor, id);
      const approverId = (await c.query(
        'select id from users where lower(email) = lower($1) and org_id = $2 and active',
        [body.approverEmail, req.actor.org],
      )).rows[0]?.id;
      if (!approverId) throw new HttpError(403, 'Aprobador no encontrado');
      await checkPin(c, approverId, body.approverPin);
      const approver = (await loadActor(c, approverId))!;
      if (REVIEW_ROLES.includes(approver.role) && !(await canSeeArea(c, approver, areaId)))
        throw new HttpError(403, 'El aprobador no tiene a su cargo el área de esta bitácora');
      const computed = compute(template, body.data);
      const v = (await c.query(
        `insert into record_versions (org_id, record_id, version, kind, data, computed, reason, author_id, approver_id, seq, prev_hash, hash)
         values ($1,$2,0,'amend',$3,$4,$5,$6,$7,0,'','') returning version, hash, server_time`,
        [req.actor.org, id, body.data, computed, body.reason, req.actor.id, approverId],
      )).rows[0];
      return { ...v, computed };
    });
  });

  // ---------------------------------------------------------------- búsqueda e integridad

  /** Busca en las bitácoras que el usuario puede ver: ID de muestra, reactivo, lote, analista, fechas. */
  app.get('/api/search', { preHandler: auth }, async (req) => {
    const q = z
      .object({
        q: z.string().trim().optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        logbookId: z.uuid().optional(),
        complies: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);
    const visible = await visibleAreaIds(pool, req.actor);
    const { rows } = await pool.query(
      `select rc.id, rc.folio, rc.record_day, rc.complies, rc.changes, rc.sealed,
              l.id as logbook_id, l.code as logbook_code, l.title as logbook_title, u.name as created_by_name
         from record_current rc join logbooks l on l.id = rc.logbook_id join users u on u.id = rc.created_by
        where rc.org_id = $1 and l.area_id = any($7)
          and ($2::text is null or rc.data::text ilike '%' || $2 || '%' or l.code ilike '%' || $2 || '%'
               or l.title ilike '%' || $2 || '%' or u.name ilike '%' || $2 || '%')
          and ($3::date is null or rc.record_day >= $3)
          and ($4::date is null or rc.record_day <= $4)
          and ($5::uuid is null or rc.logbook_id = $5)
          and ($6::boolean is null or rc.complies = $6)
        order by rc.record_day desc, rc.created_at desc limit 200`,
      [req.actor.org, q.q || null, q.from ?? null, q.to ?? null, q.logbookId ?? null, q.complies ?? null, visible],
    );
    return rows;
  });

  app.get('/api/integrity', { preHandler: auth }, async (req) => {
    const r = (await pool.query('select * from verify_chain($1)', [req.actor.org])).rows[0];
    const seals = (await pool.query(
      `select day, upto_seq, root_hash, sealed_at from seals where org_id = $1 order by day desc limit 30`,
      [req.actor.org],
    )).rows;
    return { ...r, seals };
  });

  app.post('/api/seal', { preHandler: auth }, async (req) => {
    requireRole(req.actor, SEAL_ROLES);
    const sealed = (await pool.query('select seal_pending($1) as n', [req.actor.org])).rows[0].n as number;
    return { sealed };
  });

  app.get('/api/health', async () => ({ ok: true }));

  app.register(templateRoutes(pool, auth));
  app.register(organizationRoutes(pool, auth));

  return app;
}

/** Sella los días terminados de todos los laboratorios. Se ejecuta periódicamente. */
export async function sealAllPending(pool: Pool) {
  const orgs = (await pool.query('select id from organizations')).rows;
  let n = 0;
  for (const o of orgs) n += (await pool.query('select seal_pending($1) as n', [o.id])).rows[0].n;
  return n;
}
