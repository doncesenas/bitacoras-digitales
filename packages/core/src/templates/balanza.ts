import type { TemplateDef } from '../types.js';

const r = (f: string) => ({ op: 'ref', key: f }) as const;

/**
 * Verificación diaria de balanza analítica.
 * Basada en el formato GM-BAN3/02 (Verificación de la balanza EHS-BAN-003, Gravimetría).
 * Los valores de cada pesa (masa convencional, incertidumbre, mínimo y máximo) vienen
 * del certificado de calibración del marco de pesas y se configuran por balanza.
 */
export const verificacionBalanza: TemplateDef = {
  code: 'GM-BAN',
  version: 1,
  name: 'Verificación de balanza analítica',
  area: 'Residuos',
  department: 'Gravimetría',
  standards: ['NMX-EC-17025-IMNC-2018 6.4 (equipo)'],
  description:
    'Verificación diaria con el marco de pesas antes de usar la balanza, y registro de materiales pesados.',
  sections: [
    {
      key: 'general',
      title: 'Datos generales',
      fields: [
        { key: 'fecha', label: 'Fecha', type: 'date', required: true },
        { key: 'balanza', label: 'Balanza', type: 'ref', refKind: 'equipo', required: true },
        { key: 'marcoPesas', label: 'ID marco de pesas', type: 'ref', refKind: 'equipo', required: true },
      ],
    },
    {
      key: 'verificacion',
      title: 'Verificación con pesas',
      table: {
        key: 'pesas',
        title: 'Pesas',
        constantColumns: [
          { key: 'nominal', label: 'Valor nominal', unit: 'g', decimals: 2 },
          { key: 'convencional', label: 'Masa convencional', unit: 'g', decimals: 4 },
          { key: 'incertidumbre', label: 'Incertidumbre', unit: 'g', decimals: 5 },
          { key: 'minimo', label: 'Valor mínimo', unit: 'g', decimals: 4 },
          { key: 'maximo', label: 'Valor máximo', unit: 'g', decimals: 4 },
        ],
        columns: [{ key: 'pesoReal', label: 'Peso real', type: 'number', unit: 'g', decimals: 4, required: true, min: 0 }],
        fixedRows: [
          { id: 'p0_5', label: '0.50 g', constants: { nominal: 0.5, convencional: 0.5, incertidumbre: 0.0003, minimo: 0.4997, maximo: 0.5002 } },
          { id: 'p2', label: '2.00 g', constants: { nominal: 2, convencional: 1.9987, incertidumbre: 0.0004, minimo: 1.9983, maximo: 1.9991 } },
          { id: 'p5', label: '5.00 g', constants: { nominal: 5, convencional: 4.9985, incertidumbre: 0.0005, minimo: 4.998, maximo: 4.999 } },
          { id: 'p50', label: '50.00 g', constants: { nominal: 50, convencional: 49.9922, incertidumbre: 0.001, minimo: 49.9912, maximo: 49.9932 } },
          { id: 'p100', label: '100.00 g', constants: { nominal: 100, convencional: 99.9875, incertidumbre: 0.0017, minimo: 99.9858, maximo: 99.9892 } },
          { id: 'p150', label: '150.00 g', constants: { nominal: 150, convencional: 149.9797, incertidumbre: 0.0027, minimo: 149.977, maximo: 149.9824 } },
        ],
        rowCalculations: [
          {
            key: 'pasa',
            label: 'Pasa / No pasa',
            kind: 'criterion',
            formula: { op: 'between', value: r('pesoReal'), min: r('minimo'), max: r('maximo') },
          },
        ],
      },
    },
    {
      key: 'uso',
      title: 'Materiales y reactivos pesados',
      table: {
        key: 'pesadas',
        title: 'Pesadas del día',
        columns: [
          { key: 'idRastreo', label: 'ID de rastreo', type: 'ref', refKind: 'reactivo', required: true },
          { key: 'material', label: 'Material / reactivo', type: 'text', required: true },
          { key: 'comentario', label: 'Comentario', type: 'text' },
        ],
      },
    },
  ],
  calculations: [
    {
      key: 'balanzaApta',
      label: 'Balanza apta para usarse',
      kind: 'criterion',
      formula: { op: 'allRows', table: 'pesas', key: 'pasa' },
      help: 'Si alguna pesa no pasa, la balanza no se debe usar hasta corregir.',
    },
  ],
  signatures: ['analista', 'gerente_area'],
  validationNotes: [
    'Los valores de las pesas son los del formato GM-BAN3/02 (marco EHS-MP-001, 2020). Cada balanza debe cargar los de su certificado vigente.',
  ],
};
