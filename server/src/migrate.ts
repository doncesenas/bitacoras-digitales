import { createPool, migrate } from './db.js';

const pool = createPool();
const applied = await migrate(pool);
console.log(applied.length ? `Migraciones aplicadas: ${applied.join(', ')}` : 'La base ya está al día');
await pool.end();
