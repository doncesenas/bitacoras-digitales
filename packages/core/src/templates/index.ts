import type { TemplateDef } from '../types.js';
import { verificacionBalanza } from './balanza.js';
import { inventarioQuimico } from './inventarioQuimico.js';
import { phResiduos } from './phResiduos.js';

export { verificacionBalanza, inventarioQuimico, phResiduos };

/** Plantillas del piloto (área de Residuos). */
export const pilotTemplates: TemplateDef[] = [phResiduos, verificacionBalanza, inventarioQuimico];
