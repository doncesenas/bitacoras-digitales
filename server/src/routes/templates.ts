/**
 * Machotes (plantillas de bitácora) y su control documental (ISO/IEC 17025:2017, 8.3):
 *   borrador → en revisión → firmas en orden (configurables por laboratorio) → publicado.
 * Quien crea el machote no puede firmarlo. Cada firma queda ligada a la huella del contenido
 * revisado; si el machote cambia, se vuelve a revisar desde el principio.
 * Una versión publicada nunca cambia: un cambio es una versión nueva.
 */
import { validateTemplate, type TemplateDef } from '@bitacoras/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { canSeeArea, LOGBOOK_OPEN_ROLES, TEMPLATE_AUTHOR_ROLES, visibleAreaIds, type Actor } from '../access.js';
import { withTx, type Client, type Pool } from '../db.js';
import { checkPin, HttpError, requireRole } from '../http.js';

interface ApprovalStep {
  role: string;
  meaning: string;
}

const LEGACY_ROLES: Record<string, string> = { supervisor: 'gerente_area' };

const pinSchema = z.string().min(4).max(12);
/** La estructura fina la revisa validateTemplate; aquí solo se exige que sea un objeto razonable. */
const definitionSchema = z.custom<TemplateDef>((v) => typeof v === 'object' && v !== null && !Array.isArray(v), 'Machote no válido');

export interface ApprovalFlow {
  steps: ApprovalStep[];
  /** true: se firma en el orden de la lista. false: cada paso se firma en cualquier orden. */
  ordered: boolean;
}

export const DEFAULT_FLOW: ApprovalFlow = {
  steps: [{ role: 'calidad', meaning: 'Revisó' }, { role: 'jefe', meaning: 'Aprobó' }],
  ordered: true,
};

export async function approvalFlow(c: Client | Pool, org: string): Promise<ApprovalFlow> {
  const s = (await c.query('select settings from organizations where id = $1', [org])).rows[0]?.settings;
  const steps = s?.templateApproval;
  if (!Array.isArray(steps) || steps.length === 0) return DEFAULT_FLOW;
  return { steps, ordered: s?.templateApprovalOrdered !== false };
}

/** Paso que le toca firmar a este usuario, o null si no tiene ninguno pendiente. */
function stepFor(actor: Actor, flow: ApprovalFlow, filled: Set<number>): number | null {
  if (filled.size >= flow.steps.length) return null;
  if (flow.ordered) {
    const i = filled.size;
    return fillsStep(actor, flow.steps[i]) ? i : null;
  }
  const i = flow.steps.findIndex((st, n) => !filled.has(n) && fillsStep(actor, st));
  return i === -1 ? null : i;
}

/** Un usuario puede firmar un paso si tiene ese rol (calidad documental cubre los pasos de calidad). */
function fillsStep(actor: Actor, step: ApprovalStep) {
  return actor.role === step.role || (step.role === 'calidad' && actor.role === 'calidad_documental');
}

async function loadDraft(c: Client | Pool, actor: Actor, id: string, lock = false) {
  const d = (await c.query(
    `select d.*, a.name as area_name, a.division, definition_hash(d.definition) as hash,
            u.name as created_by_name, u.title as created_by_title
       from template_drafts d join areas a on a.id = d.area_id join users u on u.id = d.created_by
      where d.id = $1 and d.org_id = $2 ${lock ? 'for update of d' : ''}`,
    [id, actor.org],
  )).rows[0];
  if (!d || !(await canSeeArea(c, actor, d.area_id))) throw new HttpError(404, 'Machote no encontrado');
  return d;
}

async function approvalsOf(c: Client | Pool, draftId: string, round: number) {
  return (await c.query(
    `select ap.step, ap.role, ap.meaning, ap.decision, ap.comment, ap.signed_at, ap.definition_hash,
            u.id as user_id, u.name, u.initials, u.title
       from template_approvals ap join users u on u.id = ap.user_id
      where ap.draft_id = $1 and ap.round = $2 order by ap.step`,
    [draftId, round],
  )).rows;
}

export function templateRoutes(pool: Pool, auth: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
  return async (app: FastifyInstance) => {
    app.addHook('preHandler', auth);

    /** Machotes vigentes (última versión de cada código) y borradores en curso, de las áreas visibles. */
    app.get('/api/templates', async (req) => {
      const visible = await visibleAreaIds(pool, req.actor);
      const current = (await pool.query(
        `select distinct on (t.code) t.id, t.code, t.version, t.name, coalesce(ar.name, t.area) as area, t.area_id, t.approved_at,
                ap.name as approved_by_name,
                (select count(*) from logbooks l where l.template_id = t.id)::int as logbooks
           from templates t join users ap on ap.id = t.approved_by left join areas ar on ar.id = t.area_id
          where t.org_id = $1 and (t.area_id is null or t.area_id = any($2))
          order by t.code, t.version desc`,
        [req.actor.org, visible],
      )).rows;
      const drafts = (await pool.query(
        `select d.id, d.code, d.name, d.status, d.round, d.updated_at, d.last_comment, a.name as area_name,
                u.name as created_by_name, t.version as base_version
           from template_drafts d join areas a on a.id = d.area_id join users u on u.id = d.created_by
           left join templates t on t.id = d.base_template
          where d.org_id = $1 and d.area_id = any($2) and d.status in ('borrador','en_revision')
          order by d.updated_at desc`,
        [req.actor.org, visible],
      )).rows;
      const flow = await approvalFlow(pool, req.actor.org);
      return { current, drafts, flow: flow.steps, ordered: flow.ordered };
    });

    app.get('/api/templates/:id', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const t = (await pool.query(
        `select t.*, coalesce(ar.name, t.area) as area, ap.name as approved_by_name, cb.name as created_by_name
           from templates t join users ap on ap.id = t.approved_by left join users cb on cb.id = t.created_by
           left join areas ar on ar.id = t.area_id
          where t.id = $1 and t.org_id = $2`,
        [id, req.actor.org],
      )).rows[0];
      if (!t || (t.area_id && !(await canSeeArea(pool, req.actor, t.area_id)))) throw new HttpError(404, 'Machote no encontrado');
      const versions = (await pool.query(
        `select t.id, t.version, t.approved_at, ap.name as approved_by_name
           from templates t join users ap on ap.id = t.approved_by where t.org_id = $1 and t.code = $2 order by t.version desc`,
        [req.actor.org, t.code],
      )).rows;
      return { ...t, versions };
    });

    /** Nuevo borrador: en blanco o a partir de la versión vigente de un machote (cambio de versión). */
    app.post('/api/template-drafts', async (req, reply) => {
      requireRole(req.actor, TEMPLATE_AUTHOR_ROLES, 'Solo calidad puede crear machotes');
      const body = z
        .object({ fromTemplateId: z.uuid().optional(), definition: definitionSchema.optional(), areaId: z.uuid().nullish() })
        .parse(req.body);

      let def: TemplateDef;
      let base: string | null = null;
      let areaId: string | null = body.areaId ?? null;
      if (body.fromTemplateId) {
        const t = (await pool.query('select * from templates where id = $1 and org_id = $2', [body.fromTemplateId, req.actor.org])).rows[0];
        if (!t) throw new HttpError(404, 'Machote no encontrado');
        const latest = (await pool.query('select max(version) as v from templates where org_id = $1 and code = $2', [req.actor.org, t.code])).rows[0].v;
        if (t.version !== latest) throw new HttpError(409, 'Solo se puede partir de la versión vigente');
        const open = (await pool.query(
          `select id from template_drafts where org_id = $1 and code = $2 and status in ('borrador','en_revision')`,
          [req.actor.org, t.code],
        )).rows[0];
        if (open) throw new HttpError(409, 'Ya hay un borrador abierto de este machote');
        // Puestos que cambiaron de nombre con el módulo de calidad (supervisor → gerente de área).
        const signatures = [...new Set(((t.definition.signatures ?? []) as string[]).map((r) => LEGACY_ROLES[r] ?? r))] as TemplateDef['signatures'];
        def = { ...t.definition, version: t.version + 1, signatures };
        base = t.id;
        // Sin área indicada, la del machote; si no tiene, la de sus bitácoras.
        areaId = body.areaId ?? t.area_id ?? (await pool.query(
          `select l.area_id from logbooks l join templates x on x.id = l.template_id
            where x.org_id = $1 and x.code = $2 and l.area_id is not null order by l.opened_at limit 1`,
          [req.actor.org, t.code],
        )).rows[0]?.area_id ?? null;
      } else if (body.definition) {
        def = { ...body.definition, version: 1 };
        const exists = (await pool.query('select 1 from templates where org_id = $1 and code = $2', [req.actor.org, def.code])).rowCount;
        if (exists) throw new HttpError(409, `Ya existe un machote con el código ${def.code}; crea una versión nueva desde él`);
      } else {
        throw new HttpError(400, 'Indica el machote de origen o la definición');
      }
      if (!areaId) throw new HttpError(400, 'Indica el área del machote');
      if (!(await canSeeArea(pool, req.actor, areaId))) throw new HttpError(403, 'No tienes esa área a tu cargo');

      const d = (await pool.query(
        `insert into template_drafts (org_id, code, name, area_id, definition, base_template, created_by)
         values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [req.actor.org, def.code, def.name ?? '', areaId, def, base, req.actor.id],
      )).rows[0];
      return reply.status(201).send({ id: d.id, issues: validateTemplate(def) });
    });

    app.get('/api/template-drafts/:id', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const d = await loadDraft(pool, req.actor, id);
      const flow = await approvalFlow(pool, req.actor.org);
      const approvals = await approvalsOf(pool, id, d.round);
      const valid = approvals.filter((a) => a.decision === 'aprobado' && a.definition_hash === d.hash);
      const filled = new Set(valid.map((a) => a.step as number));
      const mine = d.status === 'en_revision' && d.created_by !== req.actor.id && !approvals.some((a) => a.user_id === req.actor.id)
        ? stepFor(req.actor, flow, filled)
        : null;
      // En orden: el siguiente paso. Sin orden: el paso que firmaría este usuario.
      const nextStep = d.status !== 'en_revision' ? null : flow.ordered ? filled.size : mine;
      return {
        ...d, issues: validateTemplate(d.definition), flow: flow.steps, ordered: flow.ordered, approvals, nextStep, canSign: mine !== null,
      };
    });

    /** Guarda cambios del borrador. Se permite guardar incompleto; los avisos regresan en `issues`. */
    app.put('/api/template-drafts/:id', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const body = z.object({ definition: definitionSchema, areaId: z.uuid().optional() }).parse(req.body);
      requireRole(req.actor, TEMPLATE_AUTHOR_ROLES, 'Solo calidad puede editar machotes');
      return withTx(pool, async (c) => {
        const d = await loadDraft(c, req.actor, id, true);
        if (d.status !== 'borrador') throw new HttpError(409, 'Solo se edita un borrador. Retíralo de revisión primero.');
        if (body.areaId && !(await canSeeArea(c, req.actor, body.areaId))) throw new HttpError(403, 'No tienes esa área a tu cargo');
        // El código de un cambio de versión no se puede modificar.
        const def: TemplateDef = { ...body.definition, version: d.definition.version, code: d.base_template ? d.code : body.definition.code };
        await c.query(`update template_drafts set definition = $2, name = $3, code = $4, area_id = coalesce($5, area_id) where id = $1`,
          [id, def, def.name ?? '', def.code ?? '', body.areaId ?? null]);
        return { ok: true, issues: validateTemplate(def) };
      });
    });

    app.post('/api/template-drafts/:id/submit', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      requireRole(req.actor, TEMPLATE_AUTHOR_ROLES);
      return withTx(pool, async (c) => {
        const d = await loadDraft(c, req.actor, id, true);
        if (d.status !== 'borrador') throw new HttpError(409, 'El machote no está en borrador');
        const issues = validateTemplate(d.definition);
        if (issues.length) throw new HttpError(422, `El machote tiene ${issues.length} pendiente(s): ${issues[0].message}`);
        if (!d.base_template) {
          const exists = (await c.query('select 1 from templates where org_id = $1 and code = $2', [req.actor.org, d.code])).rowCount;
          if (exists) throw new HttpError(409, `Ya existe un machote con el código ${d.code}`);
        }
        await c.query(`update template_drafts set status = 'en_revision', round = round + 1, last_comment = null where id = $1`, [id]);
        return { ok: true };
      });
    });

    app.post('/api/template-drafts/:id/withdraw', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      requireRole(req.actor, TEMPLATE_AUTHOR_ROLES);
      const d = await loadDraft(pool, req.actor, id);
      if (d.status !== 'en_revision') throw new HttpError(409, 'El machote no está en revisión');
      await pool.query(`update template_drafts set status = 'borrador' where id = $1`, [id]);
      return { ok: true };
    });

    app.post('/api/template-drafts/:id/discard', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      requireRole(req.actor, TEMPLATE_AUTHOR_ROLES);
      const d = await loadDraft(pool, req.actor, id);
      if (d.status !== 'borrador') throw new HttpError(409, 'Solo se descarta un borrador');
      await pool.query(`update template_drafts set status = 'descartado' where id = $1`, [id]);
      return { ok: true };
    });

    /** Firma del paso que sigue. La última firma publica la versión. */
    app.post('/api/template-drafts/:id/approvals', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const body = z
        .object({ decision: z.enum(['aprobado', 'rechazado']), comment: z.string().trim().max(2000).optional(), pin: pinSchema })
        .parse(req.body);
      if (body.decision === 'rechazado' && !body.comment) throw new HttpError(400, 'Indica por qué se rechaza');
      return withTx(pool, async (c) => {
        await checkPin(c, req.actor.id, body.pin);
        const d = await loadDraft(c, req.actor, id, true);
        if (d.status !== 'en_revision') throw new HttpError(409, 'El machote no está en revisión');
        if (d.created_by === req.actor.id) throw new HttpError(403, 'Quien elaboró el machote no puede firmar su aprobación');

        const flow = await approvalFlow(c, req.actor.org);
        const approvals = await approvalsOf(c, id, d.round);
        if (approvals.some((a) => a.user_id === req.actor.id)) throw new HttpError(409, 'Ya firmaste este machote en esta revisión');
        const valid = approvals.filter((a) => a.decision === 'aprobado' && a.definition_hash === d.hash);
        const filled = new Set(valid.map((a) => a.step as number));
        if (filled.size >= flow.steps.length) throw new HttpError(409, 'El machote ya tiene todas sus firmas');
        const stepIdx = stepFor(req.actor, flow, filled);
        if (stepIdx === null) {
          const pending = flow.steps.filter((_, i) => !filled.has(i)).map((st) => st.role);
          throw new HttpError(403, flow.ordered ? `Este paso lo firma: ${flow.steps[filled.size].role}` : `Falta la firma de: ${pending.join(', ')}`);
        }
        const step = flow.steps[stepIdx];

        await c.query(
          `insert into template_approvals (draft_id, round, step, role, meaning, decision, comment, definition_hash, user_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [id, d.round, stepIdx, step.role, step.meaning, body.decision, body.comment ?? null, d.hash, req.actor.id],
        );

        if (body.decision === 'rechazado') {
          await c.query(`update template_drafts set status = 'borrador', last_comment = $2 where id = $1`, [id, body.comment]);
          return { status: 'borrador' };
        }
        if (filled.size + 1 < flow.steps.length) return { status: 'en_revision', signed: filled.size + 1, of: flow.steps.length };

        // Última firma: se publica como versión nueva e inmutable.
        const version = ((await c.query('select max(version) as v from templates where org_id = $1 and code = $2', [req.actor.org, d.code])).rows[0].v ?? 0) + 1;
        const def: TemplateDef = { ...d.definition, code: d.code, version, area: d.area_name };
        const t = (await c.query(
          `insert into templates (org_id, code, version, name, area, definition, approved_by, area_id, created_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
          [req.actor.org, d.code, version, def.name, d.area_name, def, req.actor.id, d.area_id, d.created_by],
        )).rows[0];
        await c.query(`update template_drafts set status = 'publicado', published_template = $2 where id = $1`, [id, t.id]);
        return { status: 'publicado', templateId: t.id, version };
      });
    });

    /** Siguiente código de libro sugerido para un machote: PM-DPH-038. */
    app.get('/api/templates/:id/next-code', async (req) => {
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const t = (await pool.query('select code from templates where id = $1 and org_id = $2', [id, req.actor.org])).rows[0];
      if (!t) throw new HttpError(404, 'Machote no encontrado');
      const codes = (await pool.query(`select code from logbooks where org_id = $1 and code like $2 || '-%'`, [req.actor.org, t.code])).rows;
      const max = codes.reduce((m, r) => Math.max(m, Number(/-(\d+)$/.exec(r.code)?.[1] ?? 0)), 0);
      return { code: `${t.code}-${String(max + 1).padStart(3, '0')}` };
    });

    /** Abre un libro de bitácora nuevo con la versión vigente de un machote. */
    app.post('/api/logbooks', async (req, reply) => {
      requireRole(req.actor, LOGBOOK_OPEN_ROLES, 'Solo calidad o jefatura abre bitácoras nuevas');
      const body = z
        .object({
          templateId: z.uuid(),
          code: z.string().trim().regex(/^[A-Z0-9][A-Z0-9-]{1,40}$/, 'Código no válido'),
          title: z.string().trim().min(3).max(200),
          equipment: z.string().trim().max(100).optional(),
          areaId: z.uuid(),
        })
        .parse(req.body);
      if (!(await canSeeArea(pool, req.actor, body.areaId))) throw new HttpError(403, 'No tienes esa área a tu cargo');
      const t = (await pool.query(
        `select t.id, (t.version = (select max(version) from templates x where x.org_id = t.org_id and x.code = t.code)) as current
           from templates t where t.id = $1 and t.org_id = $2`,
        [body.templateId, req.actor.org],
      )).rows[0];
      if (!t) throw new HttpError(404, 'Machote no encontrado');
      if (!t.current) throw new HttpError(409, 'Solo se abren bitácoras con la versión vigente del machote');
      try {
        const lb = (await pool.query(
          `insert into logbooks (org_id, template_id, code, title, equipment, area_id, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
          [req.actor.org, body.templateId, body.code, body.title, body.equipment || null, body.areaId, req.actor.id],
        )).rows[0];
        return reply.status(201).send(lb);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new HttpError(409, `Ya existe una bitácora con el código ${body.code}`);
        throw e;
      }
    });
  };
}
