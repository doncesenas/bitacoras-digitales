import type { TemplateDef } from '../types.js';

/**
 * Inventario químico del laboratorio.
 * Basado en el formato LA-IQ/02 (Bitácora de inventario químico).
 * Cada fila es un reactivo recibido; su ID de rastreo se usa después en otras bitácoras.
 */
export const inventarioQuimico: TemplateDef = {
  code: 'LA-IQ',
  version: 1,
  name: 'Inventario químico',
  area: 'General',
  standards: ['NMX-EC-17025-IMNC-2018 6.6 (productos y servicios externos)'],
  description: 'Recepción de reactivos, estándares y materiales con su lote y caducidad.',
  sections: [
    {
      key: 'reactivos',
      title: 'Reactivos recibidos',
      table: {
        key: 'reactivos',
        title: 'Reactivos',
        minRows: 1,
        columns: [
          { key: 'idRastreo', label: 'ID rastreo', type: 'text', required: true, help: 'Formato bitácora-página-consecutivo, p. ej. 003-010-01IQ' },
          { key: 'nombre', label: 'Nombre del reactivo', type: 'text', required: true },
          { key: 'fabricante', label: 'Manufacturado por', type: 'text', required: true },
          { key: 'catalogo', label: 'Número de catálogo', type: 'text' },
          { key: 'lote', label: 'Número de lote', type: 'text', required: true },
          { key: 'concentracion', label: 'Concentración, unidades', type: 'text' },
          { key: 'recepcion', label: 'Fecha de recepción', type: 'date', required: true },
          { key: 'caducidad', label: 'Fecha de caducidad', type: 'date', help: 'Vacío si el reactivo no caduca' },
        ],
      },
    },
  ],
  signatures: ['analista'],
};
