/**
 * Roles, visibilidad por área y control documental de machotes (ISO/IEC 17025:2017, 8.3).
 * Requiere TEST_DATABASE_URL (la base se borra y se recrea en cada corrida).
 */
import { randomUUID } from 'node:crypto';
import { emptyRecord, phResiduos, type RecordData } from '@bitacoras/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createPool, migrate } from '../src/db.js';
import { seed } from '../src/seed.js';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('roles, áreas y machotes', () => {
  const pool = createPool(url);
  const app = buildApp({ pool, jwtSecret: 'x'.repeat(40) });
  const tokens: Record<string, string> = {};
  let phTemplate = '';
  let phLogbook = '';
  let residuos = '';
  let draftId = '';
  let v2 = '';

  const tk = (name: string) => tokens[name];
  const call = (who: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
    app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tk(who)}` } });

  const phData = (): RecordData => {
    const data = emptyRecord(phResiduos);
    data.fields = {
      fecha: '2025-02-07', potenciometro: 'EHS-POT-001', buffer1: 4.01, buffer2: 6.87, buffer3: 9.19,
      pendiente: 98.3, temperatura: 25, stdValor: 6.86, stdL1: 6.86, stdL2: 6.87, stdL3: 6.87,
    };
    data.tables.muestras = [{ rowId: 'a', values: { idMuestra: '90001-1', l1: 7.1, l2: 7.12, temp: 25 } }];
    return data;
  };
  const sign = (who: string, decision: 'aprobado' | 'rechazado', comment?: string) =>
    call(who, 'POST', `/api/template-drafts/${draftId}/approvals`, { decision, comment, pin: '1234' });

  beforeAll(async () => {
    await pool.query('drop schema public cascade; create schema public;');
    await migrate(pool);
    await seed(pool);
    for (const n of ['ana', 'luis', 'sergio', 'carla', 'patricia', 'mario', 'diana', 'auditor']) {
      const r = await app.inject({ method: 'POST', url: '/api/login', payload: { email: `${n}@demo.lab`, pin: '1234' } });
      expect(r.statusCode).toBe(200);
      tokens[n] = r.json().token;
    }
    const lbs = (await call('ana', 'GET', '/api/logbooks')).json();
    const ph = lbs.find((l: { code: string }) => l.code === 'PM-DPH-037');
    phLogbook = ph.id;
    phTemplate = ph.template_id;
    residuos = ph.area_id;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  describe('visibilidad', () => {
    const codes = async (who: string) => (await call(who, 'GET', '/api/logbooks')).json().map((l: { code: string }) => l.code);

    it('analista y gerente ven solo las bitácoras de su área', async () => {
      expect(await codes('ana')).toContain('PM-DPH-037');
      expect(await codes('sergio')).toContain('PM-DPH-037');
      expect(await codes('luis')).toEqual([]);
    });

    it('calidad y jefatura ven todo su giro; calidad de muestreo no ve laboratorio', async () => {
      expect(await codes('carla')).toContain('PM-DPH-037');
      expect(await codes('patricia')).toContain('PM-DPH-037');
      expect(await codes('mario')).toEqual([]);
      expect(await codes('diana')).toContain('PM-DPH-037');
      const areasCarla = (await call('carla', 'GET', '/api/areas')).json().map((a: { name: string }) => a.name);
      expect(areasCarla).toEqual(expect.arrayContaining(['Residuos', 'Aguas', 'Fuentes fijas']));
      expect(areasCarla).not.toContain('Muestreo');
    });

    it('fuera de su área no se puede leer ni capturar', async () => {
      const r = await call('luis', 'GET', `/api/logbooks/${phLogbook}/records`);
      expect(r.statusCode).toBe(404);
      const cap = await call('luis', 'POST', '/api/records', { id: randomUUID(), logbookId: phLogbook, data: phData(), pin: '1234' });
      expect(cap.statusCode).toBe(404);
    });
  });

  describe('machotes', () => {
    it('solo calidad crea machotes', async () => {
      const r = await call('ana', 'POST', '/api/template-drafts', { fromTemplateId: phTemplate, areaId: residuos });
      expect(r.statusCode).toBe(403);
      const j = await call('patricia', 'POST', '/api/template-drafts', { fromTemplateId: phTemplate, areaId: residuos });
      expect(j.statusCode).toBe(403);
    });

    it('un machote nuevo incompleto se guarda, pero no se puede enviar a revisión', async () => {
      const r = await call('carla', 'POST', '/api/template-drafts', {
        areaId: residuos, definition: { code: 'PM-NUEVO', name: 'Machote en blanco', sections: [], signatures: ['analista'] },
      });
      expect(r.statusCode).toBe(201);
      expect(r.json().issues.length).toBeGreaterThan(0);
      const s = await call('carla', 'POST', `/api/template-drafts/${r.json().id}/submit`);
      expect(s.statusCode).toBe(422);
      expect((await call('carla', 'POST', `/api/template-drafts/${r.json().id}/discard`)).statusCode).toBe(200);
    });

    it('un cambio de versión parte de la vigente y no permite dos borradores a la vez', async () => {
      const r = await call('carla', 'POST', '/api/template-drafts', { fromTemplateId: phTemplate, areaId: residuos });
      expect(r.statusCode).toBe(201);
      expect(r.json().issues).toEqual([]);
      draftId = r.json().id;
      const otro = await call('diana', 'POST', '/api/template-drafts', { fromTemplateId: phTemplate, areaId: residuos });
      expect(otro.statusCode).toBe(409);

      const draft = (await call('carla', 'GET', `/api/template-drafts/${draftId}`)).json();
      expect(draft.definition.version).toBe(2);
      const def = { ...draft.definition, code: 'OTRO-CODIGO', name: 'Determinación de pH en residuos (rev. 2)' };
      const put = await call('carla', 'PUT', `/api/template-drafts/${draftId}`, { definition: def });
      expect(put.statusCode).toBe(200);
      const after = (await call('carla', 'GET', `/api/template-drafts/${draftId}`)).json();
      expect(after.code).toBe('PM-DPH');
      expect(after.name).toBe('Determinación de pH en residuos (rev. 2)');
    });

    it('el rechazo regresa el machote a borrador con el comentario', async () => {
      expect((await call('carla', 'POST', `/api/template-drafts/${draftId}/submit`)).statusCode).toBe(200);
      expect((await sign('mario', 'rechazado', 'x')).statusCode).toBe(404); // muestreo no ve laboratorio
      expect((await sign('diana', 'rechazado')).statusCode).toBe(400); // sin motivo
      const r = await sign('diana', 'rechazado', 'Falta el criterio de temperatura');
      expect(r.json().status).toBe('borrador');
      const d = (await call('carla', 'GET', `/api/template-drafts/${draftId}`)).json();
      expect(d.status).toBe('borrador');
      expect(d.last_comment).toBe('Falta el criterio de temperatura');
    });

    it('las firmas siguen el orden configurado y quien lo elaboró no firma', async () => {
      expect((await call('carla', 'POST', `/api/template-drafts/${draftId}/submit`)).statusCode).toBe(200);
      expect((await sign('carla', 'aprobado')).statusCode).toBe(403); // autora
      expect((await sign('patricia', 'aprobado')).statusCode).toBe(403); // primero firma calidad
      expect((await sign('ana', 'aprobado')).statusCode).toBe(403);
      const cal = (await call('diana', 'GET', `/api/template-drafts/${draftId}`)).json();
      expect(cal.canSign).toBe(true);
      expect((await sign('diana', 'aprobado')).json()).toEqual({ status: 'en_revision', signed: 1, of: 2 });
      expect((await sign('diana', 'aprobado')).statusCode).toBe(409); // una firma por persona

      // No se edita en revisión.
      const put = await call('carla', 'PUT', `/api/template-drafts/${draftId}`, { definition: cal.definition });
      expect(put.statusCode).toBe(409);

      const r = await sign('patricia', 'aprobado');
      expect(r.statusCode).toBe(200);
      expect(r.json().status).toBe('publicado');
      expect(r.json().version).toBe(2);
      v2 = r.json().templateId;

      const ap = await pool.query('select count(*)::int as n from template_approvals where draft_id = $1', [draftId]);
      expect(ap.rows[0].n).toBe(3); // el rechazo también queda en el historial
      await expect(pool.query('delete from template_approvals where draft_id = $1', [draftId])).rejects.toThrow();
      await expect(pool.query(`update template_drafts set name = 'x' where id = $1`, [draftId])).rejects.toThrow();
    });

    it('la versión anterior queda obsoleta: sus libros ya no reciben capturas', async () => {
      const lb = (await call('ana', 'GET', '/api/logbooks')).json().find((l: { code: string }) => l.code === 'PM-DPH-037');
      expect(lb.obsolete).toBe(true);
      const r = await call('ana', 'POST', '/api/records', { id: randomUUID(), logbookId: phLogbook, data: phData(), pin: '1234' });
      expect(r.statusCode).toBe(409);
      const old = await call('carla', 'POST', '/api/logbooks', { templateId: phTemplate, code: 'PM-DPH-099', title: 'Viejo', areaId: residuos });
      expect(old.statusCode).toBe(409);
    });

    it('calidad abre un libro nuevo con la versión vigente y el analista captura en él', async () => {
      expect((await call('ana', 'POST', '/api/logbooks', { templateId: v2, code: 'PM-DPH-038', title: 'pH', areaId: residuos })).statusCode).toBe(403);
      const code = (await call('carla', 'GET', `/api/templates/${v2}/next-code`)).json().code;
      expect(code).toBe('PM-DPH-038');
      const r = await call('carla', 'POST', '/api/logbooks', { templateId: v2, code, title: 'Determinación de pH en residuos', areaId: residuos });
      expect(r.statusCode).toBe(201);
      const dup = await call('carla', 'POST', '/api/logbooks', { templateId: v2, code, title: 'Repetido', areaId: residuos });
      expect(dup.statusCode).toBe(409);
      const cap = await call('ana', 'POST', '/api/records', { id: randomUUID(), logbookId: r.json().id, data: phData(), pin: '1234' });
      expect(cap.statusCode).toBe(201);
      expect(cap.json().folio).toBe(1);
    });

    it('el listado de machotes muestra la versión vigente y el flujo de firmas', async () => {
      const r = (await call('carla', 'GET', '/api/templates')).json();
      const ph = r.current.find((t: { code: string }) => t.code === 'PM-DPH');
      expect(ph.version).toBe(2);
      expect(ph.approved_by_name).toBe('Patricia Garza');
      expect(r.flow.map((s: { role: string }) => s.role)).toEqual(['calidad', 'jefe']);
      expect((await call('mario', 'GET', '/api/templates')).json().current).toEqual([]);
    });
  });

  describe('ruta de firmas configurable', () => {
    const flow = { steps: [{ role: 'calidad', meaning: 'Revisó' }, { role: 'jefe', meaning: 'Aprobó' }], ordered: false, pin: '1234' };

    it('solo calidad documental o administración la cambia, con PIN', async () => {
      expect((await call('carla', 'PUT', '/api/organization/approval-flow', flow)).statusCode).toBe(403);
      expect((await call('diana', 'PUT', '/api/organization/approval-flow', { ...flow, pin: '9999' })).statusCode).toBe(403);
      expect((await call('diana', 'PUT', '/api/organization/approval-flow', { ...flow, steps: [] })).statusCode).toBe(400);
      const r = await call('diana', 'PUT', '/api/organization/approval-flow', flow);
      expect(r.statusCode).toBe(200);
      const o = (await call('carla', 'GET', '/api/organization')).json();
      expect(o.ordered).toBe(false);
      expect(o.canEdit).toBe(false);
      expect(o.changed_by_name).toBe('Diana Salinas');
    });

    it('sin orden, la jefatura puede firmar primero y se publica al juntar todas las firmas', async () => {
      const lbs = (await call('carla', 'GET', '/api/logbooks')).json();
      const ban = lbs.find((l: { code: string }) => l.code === 'GM-BAN8-006');
      draftId = (await call('carla', 'POST', '/api/template-drafts', { fromTemplateId: ban.template_id, areaId: residuos })).json().id;
      expect((await call('carla', 'POST', `/api/template-drafts/${draftId}/submit`)).statusCode).toBe(200);

      // Con un machote en revisión no se cambia la ruta.
      expect((await call('diana', 'PUT', '/api/organization/approval-flow', flow)).statusCode).toBe(409);

      const first = await sign('patricia', 'aprobado');
      expect(first.json()).toEqual({ status: 'en_revision', signed: 1, of: 2 });
      expect((await sign('sergio', 'aprobado')).statusCode).toBe(403); // gerente de área no está en la ruta
      const view = (await call('diana', 'GET', `/api/template-drafts/${draftId}`)).json();
      expect(view.canSign).toBe(true);
      expect(view.nextStep).toBe(0);
      const last = await sign('diana', 'aprobado');
      expect(last.json().status).toBe('publicado');
      expect(last.json().version).toBe(2);
    });
  });

  describe('machotes anteriores al módulo de calidad', () => {
    it('un machote sin área toma la de sus bitácoras al crear una versión nueva', async () => {
      const org = (await pool.query(`select id from organizations limit 1`)).rows[0].id;
      const carla = (await pool.query(`select id from users where email = 'carla@demo.lab'`)).rows[0].id;
      const def = { ...phResiduos, code: 'PM-VIEJO', version: 1, name: 'Machote viejo', signatures: ['analista', 'supervisor'] };
      const t = (await pool.query(
        `insert into templates (org_id, code, version, name, area, definition, approved_by) values ($1,'PM-VIEJO',1,'Machote viejo','Residuos',$2,$3) returning id`,
        [org, def, carla],
      )).rows[0].id;
      await pool.query(`insert into logbooks (org_id, template_id, code, title, area_id) values ($1,$2,'PM-VIEJO-001','Viejo',$3)`, [org, t, residuos]);
      const r = await call('diana', 'POST', '/api/template-drafts', { fromTemplateId: t, areaId: null });
      expect(r.statusCode).toBe(201);
      const d = (await call('diana', 'GET', `/api/template-drafts/${r.json().id}`)).json();
      expect(d.area_id).toBe(residuos);
      // El puesto "supervisor" de los machotes viejos pasa a "gerente de área" y el borrador ya se puede enviar.
      expect(d.definition.signatures).toEqual(['analista', 'gerente_area']);
      expect(d.issues).toEqual([]);
      expect((await call('diana', 'POST', `/api/template-drafts/${d.id}/submit`)).statusCode).toBe(200);
    });
  });
});
