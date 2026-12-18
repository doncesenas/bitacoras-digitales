import { defineConfig } from 'vitest/config';

// Las pruebas comparten una base de datos que cada archivo borra y recrea: se corren una tras otra.
export default defineConfig({ test: { fileParallelism: false } });
