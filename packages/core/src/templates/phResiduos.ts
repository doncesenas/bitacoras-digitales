import type { TemplateDef } from '../types.js';

const r = (f: string) => ({ op: 'ref', key: f }) as const;
const c = (v: number) => ({ op: 'const', value: v }) as const;

/**
 * Determinación de pH en residuos (corrosividad, característica "C" del CRETIB).
 * Equivale a la bitácora PM-DPH de papel.
 *
 * BORRADOR: el formato exacto de la bitácora en papel no se tiene todavía. La estructura
 * (calibración con 3 buffers, verificación con estándar, lecturas por duplicado) sigue el
 * mismo patrón que la bitácora WC-CCA/02 y debe confirmarse con el procedimiento del laboratorio.
 */
export const phResiduos: TemplateDef = {
  code: 'PM-DPH',
  version: 1,
  name: 'Determinación de pH en residuos (corrosividad)',
  area: 'Residuos',
  department: 'Residuos',
  standards: ['NOM-052-SEMARNAT-2005 (CRETIB, corrosividad)'],
  description: 'Calibración del potenciómetro, verificación y lectura de pH por muestra.',
  sections: [
    {
      key: 'general',
      title: 'Datos generales',
      fields: [
        { key: 'fecha', label: 'Fecha de análisis', type: 'date', required: true },
        { key: 'potenciometro', label: 'Potenciómetro', type: 'ref', refKind: 'equipo', required: true },
      ],
    },
    {
      key: 'calibracion',
      title: 'Calibración',
      fields: [
        { key: 'buffer1', label: 'Buffer 1', type: 'number', unit: 'U. pH', decimals: 2, required: true, min: 0, max: 14 },
        { key: 'buffer2', label: 'Buffer 2', type: 'number', unit: 'U. pH', decimals: 2, required: true, min: 0, max: 14 },
        { key: 'buffer3', label: 'Buffer 3', type: 'number', unit: 'U. pH', decimals: 2, required: true, min: 0, max: 14 },
        { key: 'pendiente', label: 'Pendiente', type: 'number', unit: '%', decimals: 1, required: true, min: 0, max: 200 },
        { key: 'temperatura', label: 'Temperatura', type: 'number', unit: '°C', decimals: 1, required: true },
      ],
    },
    {
      key: 'verificacion',
      title: 'Verificación con estándar',
      fields: [
        { key: 'stdValor', label: 'Valor del estándar', type: 'number', unit: 'U. pH', decimals: 2, required: true },
        { key: 'stdL1', label: 'Lectura 1', type: 'number', unit: 'U. pH', decimals: 2, required: true },
        { key: 'stdL2', label: 'Lectura 2', type: 'number', unit: 'U. pH', decimals: 2, required: true },
        { key: 'stdL3', label: 'Lectura 3', type: 'number', unit: 'U. pH', decimals: 2, required: true },
      ],
    },
    {
      key: 'muestras',
      title: 'Muestras',
      table: {
        key: 'muestras',
        title: 'Lecturas por muestra',
        minRows: 1,
        columns: [
          { key: 'idMuestra', label: 'ID muestra', type: 'ref', refKind: 'muestra', required: true },
          { key: 'l1', label: 'Lectura 1', type: 'number', unit: 'U. pH', decimals: 2, required: true, min: 0, max: 14 },
          { key: 'l2', label: 'Lectura 2', type: 'number', unit: 'U. pH', decimals: 2, required: true, min: 0, max: 14 },
          { key: 'temp', label: 'T °C', type: 'number', unit: '°C', decimals: 1, required: true },
        ],
        rowCalculations: [
          { key: 'promedio', label: 'Promedio', decimals: 2, formula: { op: 'avg', args: [r('l1'), r('l2')] } },
          {
            key: 'duplicadoOk',
            label: 'Duplicado ≤ 0.1',
            kind: 'criterion',
            formula: { op: 'lte', args: [{ op: 'abs', arg: { op: 'sub', args: [r('l1'), r('l2')] } }, c(0.1)] },
          },
          {
            key: 'corrosivo',
            label: 'Corrosivo (pH ≤ 2 o ≥ 12.5)',
            kind: 'flag',
            formula: {
              op: 'or',
              args: [
                { op: 'lte', args: [r('promedio'), c(2)] },
                { op: 'gte', args: [r('promedio'), c(12.5)] },
              ],
            },
          },
        ],
      },
    },
  ],
  calculations: [
    {
      key: 'pendienteOk',
      label: 'Pendiente entre 95 y 105 %',
      kind: 'criterion',
      formula: { op: 'between', value: r('pendiente'), min: c(95), max: c(105) },
    },
    { key: 'stdPromedio', label: 'Promedio del estándar', decimals: 2, formula: { op: 'avg', args: [r('stdL1'), r('stdL2'), r('stdL3')] } },
    {
      key: 'stdOk',
      label: 'Estándar dentro de ± 0.05',
      kind: 'criterion',
      formula: {
        op: 'lte',
        args: [{ op: 'abs', arg: { op: 'sub', args: [r('stdPromedio'), r('stdValor')] } }, c(0.05)],
      },
    },
    {
      key: 'duplicadosOk',
      label: 'Todos los duplicados cumplen',
      kind: 'criterion',
      formula: { op: 'allRows', table: 'muestras', key: 'duplicadoOk' },
    },
  ],
  signatures: ['analista', 'gerente_area'],
  validationNotes: [
    'Confirmar con el procedimiento del laboratorio: criterio de pendiente (95–105 %), tolerancia del estándar (± 0.05) y del duplicado (≤ 0.1).',
    'El límite de corrosividad (pH ≤ 2 o ≥ 12.5) es el de la NOM-052-SEMARNAT-2005 para residuos acuosos.',
  ],
};
