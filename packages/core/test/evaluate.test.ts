import { describe, expect, it } from 'vitest';
import { computeRecord, emptyRecord, phResiduos, verificacionBalanza, inventarioQuimico } from '../src/index.js';

describe('verificación de balanza', () => {
  // Valores tomados de la página 001 de la bitácora GM-BAN3-015 (2020/10/22).
  const lecturas: Record<string, number> = {
    p0_5: 0.5, p2: 1.999, p5: 4.9986, p50: 49.9922, p100: 99.987, p150: 149.978,
  };

  it('marca "Pasa" en cada pesa y la balanza como apta', () => {
    const data = emptyRecord(verificacionBalanza);
    data.fields = { fecha: '2020-10-22', balanza: 'EHS-BAN-003', marcoPesas: 'EHS-MP-001' };
    data.tables.pesas = Object.entries(lecturas).map(([rowId, v]) => ({ rowId, values: { pesoReal: v } }));
    const res = computeRecord(verificacionBalanza, data);
    expect(res.errors).toEqual([]);
    expect(res.tables.pesas.every((r) => r.values.pasa === true)).toBe(true);
    expect(res.calculations.balanzaApta).toBe(true);
    expect(res.complies).toBe(true);
  });

  it('una pesa fuera de rango hace que la balanza no sea apta', () => {
    const data = emptyRecord(verificacionBalanza);
    data.fields = { fecha: '2020-10-22', balanza: 'EHS-BAN-003', marcoPesas: 'EHS-MP-001' };
    data.tables.pesas = Object.entries(lecturas).map(([rowId, v]) => ({
      rowId, values: { pesoReal: rowId === 'p50' ? 49.995 : v },
    }));
    const res = computeRecord(verificacionBalanza, data);
    expect(res.tables.pesas.find((r) => r.rowId === 'p50')?.values.pasa).toBe(false);
    expect(res.calculations.balanzaApta).toBe(false);
    expect(res.complies).toBe(false);
  });

  it('sin lecturas el resultado queda pendiente, no "No cumple"', () => {
    const res = computeRecord(verificacionBalanza, emptyRecord(verificacionBalanza));
    expect(res.complies).toBeNull();
    expect(res.errors.length).toBeGreaterThan(0);
  });
});

describe('pH en residuos', () => {
  const base = () => {
    const d = emptyRecord(phResiduos);
    d.fields = {
      fecha: '2025-02-07', potenciometro: 'EHS-POT-001',
      buffer1: 4.01, buffer2: 6.87, buffer3: 9.19, pendiente: 98.3, temperatura: 25,
      stdValor: 6.86, stdL1: 6.86, stdL2: '6,87', stdL3: 6.87,
    };
    d.tables.muestras = [
      { rowId: 'a', values: { idMuestra: '89822-1', l1: 1.8, l2: 1.85, temp: 25 } },
      { rowId: 'b', values: { idMuestra: '89822-3', l1: 7.02, l2: 7.04, temp: 25 } },
    ];
    return d;
  };

  it('calcula promedios, acepta coma decimal y marca corrosividad', () => {
    const res = computeRecord(phResiduos, base());
    expect(res.errors).toEqual([]);
    expect(res.calculations.stdPromedio).toBe(6.87);
    expect(res.tables.muestras[0].values.promedio).toBe(1.83);
    expect(res.tables.muestras[0].values.corrosivo).toBe(true);
    expect(res.tables.muestras[1].values.corrosivo).toBe(false);
    expect(res.complies).toBe(true);
  });

  it('una pendiente fuera de 95–105 % no cumple', () => {
    const d = base();
    d.fields.pendiente = 93.3;
    expect(computeRecord(phResiduos, d).calculations.pendienteOk).toBe(false);
  });

  it('rechaza un pH fuera de 0–14', () => {
    const d = base();
    d.tables.muestras[0].values.l1 = 15;
    const res = computeRecord(phResiduos, d);
    expect(res.errors.some((e) => e.path === 'tables.muestras.a.l1')).toBe(true);
  });
});

describe('inventario químico', () => {
  it('exige al menos un reactivo y valida fechas', () => {
    const d = emptyRecord(inventarioQuimico);
    expect(computeRecord(inventarioQuimico, d).errors[0].message).toMatch(/al menos 1/);
    d.tables.reactivos = [{ rowId: 'r1', values: {
      idRastreo: '003-010-01IQ', nombre: 'Diclorometano GC-FID 4L', fabricante: 'TEDIA',
      catalogo: 'DG2810', lote: '19010548', concentracion: '99.99%', recepcion: '2019/06/19', caducidad: '2021-02-03',
    } }];
    const res = computeRecord(inventarioQuimico, d);
    expect(res.errors).toEqual([{ path: 'tables.reactivos.r1.recepcion', message: 'Fecha de recepción debe tener formato AAAA-MM-DD' }]);
  });
});

import { pilotTemplates, toKey, validateTemplate } from '../src/index.js';

describe('validación de machotes', () => {
  it('las plantillas del piloto son válidas', () => {
    for (const t of pilotTemplates) expect(validateTemplate(t), t.code).toEqual([]);
  });

  it('detecta un cálculo que usa un campo inexistente y claves repetidas', () => {
    const bad = structuredClone(phResiduos);
    bad.calculations![0].formula = { op: 'between', value: { op: 'ref', key: 'pendient' }, min: { op: 'const', value: 95 }, max: { op: 'const', value: 105 } };
    bad.sections[1].fields![1].key = 'buffer1';
    const msgs = validateTemplate(bad).map((i) => i.message);
    expect(msgs).toContain('Pendiente entre 95 y 105 %: usa "pendient", que no existe antes de este cálculo');
    expect(msgs).toContain('La clave "buffer1" está repetida');
  });

  it('convierte nombres en claves', () => {
    expect(toKey('Lectura del estándar 1')).toBe('lecturaDelEstandar1');
    expect(toKey('°C')).toBe('c');
    expect(toKey('3 réplicas')).toBe('c3Replicas');
  });
});
