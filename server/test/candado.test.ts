/**
 * Pruebas del candado de inmutabilidad contra una base PostgreSQL real.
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

d('candado de registros', () => {
  const pool = createPool(url);
  const app = buildApp({ pool, jwtSecret: 'x'.repeat(40) });
  let org = '';
  let ana = '';
  let sergio = '';
  let phLogbook = '';

  const login = async (email: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/login', payload: { email, pin: '1234' } });
    expect(r.statusCode).toBe(200);
    return r.json().token as string;
  };
  const call = (token: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
    app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${token}` } });

  const phData = (pendiente = 98.3): RecordData => {
    const data = emptyRecord(phResiduos);
    data.fields = {
      fecha: '2025-02-07', potenciometro: 'EHS-POT-001', buffer1: 4.01, buffer2: 6.87, buffer3: 9.19,
      pendiente, temperatura: 25, stdValor: 6.86, stdL1: 6.86, stdL2: 6.87, stdL3: 6.87,
    };
    data.tables.muestras = [{ rowId: 'a', values: { idMuestra: '89822-1', l1: 1.8, l2: 1.85, temp: 25 } }];
    return data;
  };

  /** Simula que pasó un día moviendo la zona horaria del laboratorio al extremo opuesto. */
  const advanceDay = async () => {
    await pool.query(`update organizations set timezone = 'Etc/GMT-14' where id = $1`, [org]);
  };

  beforeAll(async () => {
    await pool.query('drop schema public cascade; create schema public;');
    await migrate(pool);
    org = await seed(pool, 'Etc/GMT+12');
    ana = await login('ana@demo.lab');
    sergio = await login('sergio@demo.lab');
    const logbooks = (await call(ana, 'GET', '/api/logbooks')).json();
    phLogbook = logbooks.find((l: { code: string }) => l.code === 'PM-DPH-037').id;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  let recordId = '';

  it('captura un registro con folio consecutivo y resultado calculado en el servidor', async () => {
    recordId = randomUUID();
    const r = await call(ana, 'POST', '/api/records', { id: recordId, logbookId: phLogbook, data: phData(), pin: '1234' });
    expect(r.statusCode).toBe(201);
    expect(r.json().folio).toBe(1);
    expect(r.json().computed.complies).toBe(true);
    expect(r.json().computed.tables.muestras[0].values.corrosivo).toBe(true);
  });

  it('reenviar la misma captura (sin internet) no la duplica', async () => {
    const r = await call(ana, 'POST', '/api/records', { id: recordId, logbookId: phLogbook, data: phData(), pin: '1234' });
    expect(r.statusCode).toBe(200);
    expect(r.json().duplicate).toBe(true);
  });

  it('rechaza una captura con PIN incorrecto', async () => {
    const r = await call(ana, 'POST', '/api/records', { id: randomUUID(), logbookId: phLogbook, data: phData(), pin: '9999' });
    expect(r.statusCode).toBe(403);
  });

  it('el mismo día permite corregir con motivo y conserva la versión anterior', async () => {
    const sinMotivo = await call(ana, 'POST', `/api/records/${recordId}/corrections`, { data: phData(93.3), reason: '', pin: '1234' });
    expect(sinMotivo.statusCode).toBe(400);

    const r = await call(ana, 'POST', `/api/records/${recordId}/corrections`, {
      data: phData(93.3), reason: 'Error de transcripción en la pendiente', pin: '1234',
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().computed.complies).toBe(false);

    const detail = (await call(ana, 'GET', `/api/records/${recordId}`)).json();
    expect(detail.versions.map((v: { kind: string }) => v.kind)).toEqual(['create', 'correct']);
    expect(detail.versions[0].data.fields.pendiente).toBe(98.3);
    expect(detail.data.fields.pendiente).toBe(93.3);
  });

  it('nadie puede modificar ni borrar una versión, ni siquiera con SQL directo', async () => {
    await expect(pool.query(`update record_versions set data = '{}' where record_id = $1`, [recordId])).rejects.toThrow(/inmutable/);
    await expect(pool.query(`delete from record_versions where record_id = $1`, [recordId])).rejects.toThrow(/inmutable/);
    await expect(pool.query(`delete from records where id = $1`, [recordId])).rejects.toThrow(/inmutable/);
    await expect(pool.query(`truncate record_versions cascade`)).rejects.toThrow(/inmutable/);
  });

  it('el gerente de área firma la revisión', async () => {
    const r = await call(sergio, 'POST', `/api/records/${recordId}/signatures`, { meaning: 'Revisó', pin: '1234' });
    expect(r.statusCode).toBe(200);
    const analistaRevisa = await call(ana, 'POST', `/api/records/${recordId}/signatures`, { meaning: 'Revisó', pin: '1234' });
    expect(analistaRevisa.statusCode).toBe(403);
    const detail = (await call(ana, 'GET', `/api/records/${recordId}`)).json();
    expect(detail.signatures).toHaveLength(1);
    expect(detail.signatures[0].meaning).toBe('Revisó');
  });

  it('al día siguiente el registro queda sellado y ya no se puede corregir', async () => {
    await advanceDay();
    const seal = await call(sergio, 'POST', '/api/seal');
    expect(seal.json().sealed).toBe(1);

    const r = await call(ana, 'POST', `/api/records/${recordId}/corrections`, {
      data: phData(99), reason: 'Intento de corrección tardía', pin: '1234',
    });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatch(/sellado/);
  });

  it('una enmienda exige la aprobación de un revisor del área y no borra el original', async () => {
    const sinAprobador = await call(ana, 'POST', `/api/records/${recordId}/amendments`, {
      data: phData(98.3), reason: 'Se confirmó con el registro del equipo que la pendiente fue 98.3 %',
      pin: '1234', approverEmail: 'luis@demo.lab', approverPin: '1234',
    });
    expect(sinAprobador.statusCode).toBe(409);

    const r = await call(ana, 'POST', `/api/records/${recordId}/amendments`, {
      data: phData(98.3), reason: 'Se confirmó con el registro del equipo que la pendiente fue 98.3 %',
      pin: '1234', approverEmail: 'sergio@demo.lab', approverPin: '1234',
    });
    expect(r.statusCode).toBe(200);
    const detail = (await call(ana, 'GET', `/api/records/${recordId}`)).json();
    expect(detail.versions.map((v: { kind: string }) => v.kind)).toEqual(['create', 'correct', 'sign', 'amend']);
    expect(detail.versions[3].approver_name).toBe('Sergio Ramírez');
    expect(detail.complies).toBe(true);
    // La firma de revisión era de la versión anterior: la enmienda debe revisarse de nuevo.
    expect(detail.signatures).toHaveLength(0);
  });

  it('la búsqueda encuentra el registro por ID de muestra', async () => {
    const r = (await call(ana, 'GET', '/api/search?q=89822-1')).json();
    expect(r.map((x: { id: string }) => x.id)).toContain(recordId);
  });

  it('la verificación de integridad pasa con la cadena intacta', async () => {
    const r = (await call(ana, 'GET', '/api/integrity')).json();
    expect(r.ok).toBe(true);
    expect(Number(r.checked)).toBe(4);
    expect(Number(r.seals_checked)).toBe(1);
  });

  it('detecta una alteración hecha por alguien con acceso total a la base', async () => {
    // Un administrador de base de datos puede apagar los triggers. La cadena lo delata.
    const c = await pool.connect();
    try {
      await c.query(`set session_replication_role = replica`);
      await c.query(
        `update record_versions set data = jsonb_set(data, '{fields,pendiente}', '100') where record_id = $1 and version = 1`,
        [recordId],
      );
    } finally {
      await c.query(`set session_replication_role = origin`);
      c.release();
    }
    const r = (await call(ana, 'GET', '/api/integrity')).json();
    expect(r.ok).toBe(false);
    expect(Number(r.broken_seq)).toBe(1);
    expect(r.problem).toMatch(/alterado/);
  });
});
