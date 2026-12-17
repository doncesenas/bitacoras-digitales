import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { buildApp, sealAllPending } from './app.js';
import { createPool, migrate } from './db.js';

const pool = createPool();
await migrate(pool);

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) {
  console.error('JWT_SECRET debe tener al menos 32 caracteres');
  process.exit(1);
}

const app = buildApp({ pool, jwtSecret: secret, logger: true });

// En producción el mismo servidor entrega la app web ya compilada (web/dist).
const webDist = process.env.WEB_DIST ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist');
if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist, wildcard: false });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api/') ? reply.status(404).send({ error: 'No encontrado' }) : reply.sendFile('index.html'),
  );
}

// Sellado automático: cada 5 minutos se sellan los días que ya terminaron.
const SEAL_EVERY_MS = 5 * 60 * 1000;
const runSeal = () =>
  sealAllPending(pool)
    .then((n) => n && app.log.info(`Días sellados: ${n}`))
    .catch((e) => app.log.error(e, 'Fallo al sellar'));
await runSeal();
setInterval(runSeal, SEAL_EVERY_MS);

await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
