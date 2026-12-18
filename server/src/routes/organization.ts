/**
 * Configuración del laboratorio: por ahora, la ruta de firmas con que se aprueban los machotes.
 * Cada laboratorio decide quién firma, cuántas firmas lleva y si importa el orden.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RoleName } from '../access.js';
import { withTx, type Pool } from '../db.js';
import { checkPin, HttpError, requireRole } from '../http.js';
import { approvalFlow } from './templates.js';

/** Quién cambia la ruta de firmas: calidad documental (ISO) y administración. */
export const SETTINGS_ROLES: RoleName[] = ['calidad_documental', 'admin'];
const SIGNER_ROLES = ['gerente_area', 'calidad', 'jefe', 'calidad_documental'] as const;

export function organizationRoutes(pool: Pool, auth: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
  return async (app: FastifyInstance) => {
    app.addHook('preHandler', auth);

    app.get('/api/organization', async (req) => {
      const o = (await pool.query(
        `select o.name, o.timezone, o.settings->>'templateApprovalChangedAt' as changed_at, u.name as changed_by_name
           from organizations o left join users u on u.id::text = o.settings->>'templateApprovalChangedBy' where o.id = $1`,
        [req.actor.org],
      )).rows[0];
      const flow = await approvalFlow(pool, req.actor.org);
      return { ...o, flow: flow.steps, ordered: flow.ordered, canEdit: SETTINGS_ROLES.includes(req.actor.role) };
    });

    app.put('/api/organization/approval-flow', async (req) => {
      requireRole(req.actor, SETTINGS_ROLES, 'Solo calidad documental o administración cambia la ruta de firmas');
      const body = z
        .object({
          steps: z.array(z.object({ role: z.enum(SIGNER_ROLES), meaning: z.string().trim().min(2).max(40) })).min(1).max(5),
          ordered: z.boolean(),
          pin: z.string().min(4).max(12),
        })
        .parse(req.body);
      return withTx(pool, async (c) => {
        await checkPin(c, req.actor.id, body.pin);
        // Las firmas ya dadas apuntan a un paso de la ruta actual: no se cambia la ruta a media revisión.
        const open = (await c.query(`select count(*)::int as n from template_drafts where org_id = $1 and status = 'en_revision'`, [req.actor.org])).rows[0].n;
        if (open > 0) throw new HttpError(409, `Hay ${open} machote(s) en revisión. Espera a que se publiquen o retíralos de revisión antes de cambiar la ruta.`);
        await c.query(
          `update organizations set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object(
             'templateApproval', $2::jsonb, 'templateApprovalOrdered', $3::boolean,
             'templateApprovalChangedBy', $4::text, 'templateApprovalChangedAt', now()::text)
           where id = $1`,
          [req.actor.org, JSON.stringify(body.steps), body.ordered, req.actor.id],
        );
        return { ok: true };
      });
    });
  };
}
