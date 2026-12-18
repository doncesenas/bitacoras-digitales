import bcrypt from 'bcryptjs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { loadActor, type Actor, type RoleName } from './access.js';
import type { Client, Pool } from './db.js';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string };
  }
}

/**
 * Valida la sesión y carga al usuario desde la base en cada petición: si se le cambia el rol
 * o se desactiva, el cambio aplica de inmediato.
 */
export function authHook(pool: Pool) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.status(401).send({ error: 'Sesión no válida' });
    }
    const actor = await loadActor(pool, req.user.sub);
    if (!actor) return reply.status(401).send({ error: 'Usuario inactivo' });
    req.actor = actor;
  };
}

export function requireRole(actor: Actor, roles: RoleName[], message = 'Tu puesto no tiene permiso para esta acción') {
  if (!roles.includes(actor.role)) throw new HttpError(403, message);
}

/** Firma electrónica: vuelve a pedir el PIN del usuario en cada acción que firma. */
export async function checkPin(c: Client | Pool, userId: string, pin: string) {
  const u = (await c.query('select pin_hash, active from users where id = $1', [userId])).rows[0];
  if (!u || !u.active || !(await bcrypt.compare(pin, u.pin_hash))) throw new HttpError(403, 'PIN incorrecto');
}
