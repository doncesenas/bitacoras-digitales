# Bitácoras Digitales

Bitácoras electrónicas para laboratorios de prueba (ambientales, alimentos, ambiente laboral).
El analista captura en el momento desde el celular, la tableta o la computadora, aun sin internet,
y cada registro queda sellado y auditable conforme a la NMX-EC-17025-IMNC-2018 (ISO/IEC 17025:2017).

Piloto: **área de Residuos**.

## Qué hace hoy (prototipo)

- **Motor de plantillas.** Cada bitácora se define con campos, tablas, cálculos y criterios de aceptación
  (`packages/core`). Incluye tres plantillas del piloto:
  - `PM-DPH` Determinación de pH en residuos (corrosividad, NOM-052). *Borrador: confirmar criterios con el procedimiento.*
  - `GM-BAN` Verificación de balanza analítica (basada en el formato GM-BAN3/02).
  - `LA-IQ` Inventario químico (basada en el formato LA-IQ/02).
- **Cálculos automáticos.** Promedios, "Pasa / No pasa", "Cumple SÍ/NO", corrosividad. Acepta coma decimal.
- **Candado de inmutabilidad** (en la base de datos, no solo en la app):
  - Nada se modifica ni se borra; la base rechaza `UPDATE`, `DELETE` y `TRUNCATE`.
  - Correcciones solo el mismo día (hora local del laboratorio), con motivo; la versión anterior queda visible.
  - Al terminar el día el registro se sella. Después solo admite **enmiendas** aprobadas por un supervisor con su PIN.
  - Cada movimiento lleva la huella SHA-256 del anterior. "Verificar integridad" detecta cualquier alteración,
    incluso una hecha directamente en la base por alguien con acceso total.
- **Firma electrónica por PIN** en cada captura, corrección, firma de revisión y enmienda.
- **Captura sin internet.** La app (PWA) guarda las capturas en el dispositivo con su hora y las envía al
  reconectar; el analista las firma con su PIN al enviarlas. Reenviar una captura no la duplica.
- **Búsqueda** por ID de muestra, reactivo, lote, analista, bitácora, fechas o resultado.

## Estructura

```
packages/core   Modelo de plantillas, motor de cálculo y plantillas del piloto (TypeScript, sin dependencias)
server          API (Fastify + PostgreSQL). migrations/001_init.sql contiene el candado
web             App web progresiva (React + Vite), instalable en celular y computadora
```

## Correr en tu computadora

Requisitos: Node.js 22 y Docker (para PostgreSQL).

```bash
npm install
docker compose up -d                 # PostgreSQL en localhost:5432
cp server/.env.example server/.env   # y cambia JWT_SECRET
export $(cat server/.env | xargs)    # en Windows PowerShell define las variables a mano
npm run db:seed                      # crea tablas y datos de demostración
npm run build -w @bitacoras/core
npm run dev:server                   # API en http://localhost:3000
npm run dev:web                      # App en http://localhost:5173
```

Usuarios de demostración (PIN `1234`): `ana@demo.lab` (analista), `luis@demo.lab` (analista),
`sergio@demo.lab` (supervisor), `carla@demo.lab` (calidad), `auditor@demo.lab` (auditor).

Para producción: `npm run build` y luego `npm start -w server`; el servidor entrega también la app web.

## Usar Supabase como base de datos

Supabase es PostgreSQL administrado: el candado funciona igual. Se usa **solo como base de datos**;
toda lectura y escritura pasa por el servidor de la app (la migración `002` bloquea la API automática
de Supabase activando Row Level Security y retirando permisos a `anon` y `authenticated`).

1. Crea el proyecto en Supabase y guarda la contraseña de la base.
2. En **Connect**, copia la cadena del **Session pooler** (funciona en redes sin IPv6).
3. En **Project Settings > Database > SSL**, descarga el certificado y guárdalo en `server/`.
4. Llena `server/.env` con `DATABASE_URL`, `DATABASE_SSL=require` y `DATABASE_SSL_CA` (ver `.env.example`).
5. `npm run db:seed` crea las tablas y los datos de demostración en Supabase.

No subas `server/.env` a GitHub (ya está en `.gitignore`). Si agregas tablas nuevas, actívales Row Level Security.

## Pruebas

```bash
npm test -w @bitacoras/core
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/bitacoras_test npm test -w server
```

Las pruebas del servidor **borran y recrean** la base indicada en `TEST_DATABASE_URL`; usa una base local exclusiva para pruebas, nunca la de Supabase.

## Pendiente

- Confirmar con el laboratorio piloto los criterios de la plantilla de pH y el resto de bitácoras de Residuos
  (inflamabilidad, reactividad, preparación de soluciones, horno, temperatura y humedad).
- Sello de tiempo NOM-151 con un PSC (la tabla `seal_timestamps` ya existe).
- Copia de los sellos en almacenamiento WORM.
- Editor de plantillas con aprobación de calidad, catálogos de reactivos, equipos y muestras ligados por ID.
- Exportar a PDF para auditoría y paquete de validación (17025, 7.11.2).
