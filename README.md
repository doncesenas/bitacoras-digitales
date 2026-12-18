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
  - Al terminar el día el registro se sella. Después solo admite **enmiendas** aprobadas con su PIN por otra persona que revise el área (gerente de área, calidad o jefatura).
  - Cada movimiento lleva la huella SHA-256 del anterior. "Verificar integridad" detecta cualquier alteración,
    incluso una hecha directamente en la base por alguien con acceso total.
- **Firma electrónica por PIN** en cada captura, corrección, firma de revisión y enmienda.
- **Captura sin internet.** La app (PWA) guarda las capturas en el dispositivo con su hora y las envía al
  reconectar; el analista las firma con su PIN al enviarlas. Reenviar una captura no la duplica.
- **Roles y áreas según el organigrama.** Analistas y gerentes de área ven solo su área; calidad y jefatura
  ven todas las áreas de su giro (análisis y laboratorio, o muestreo); calidad documental (ISO) y auditores ven todo.
- **Machotes con control documental** (17025, 8.3). Calidad arma cada bitácora en un editor visual (secciones,
  campos, tablas con filas fijas, cálculos y criterios) con vista previa donde puede probar los cálculos.
  El machote pasa por firmas en orden: por omisión calidad (Revisó) y luego jefatura (Aprobó); quién firma, cuántas firmas y si
  importa el orden se configura por laboratorio en la pantalla **Organización** (calidad documental o administración, con PIN). Quien lo elabora no puede firmarlo, cada firma queda
  ligada a la huella del contenido y un rechazo lo regresa a borrador con el comentario. Una versión aprobada nunca
  cambia: un cambio es una versión nueva, y los libros abiertos con la anterior se conservan pero ya no reciben capturas.
  Calidad o jefatura abre libros nuevos (p. ej. `PM-DPH-038`) con la versión vigente.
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

Usuarios de demostración (PIN `1234`):

| Correo | Puesto |
| --- | --- |
| `ana@demo.lab` | Analista de Residuos |
| `luis@demo.lab` | Analista de Aguas |
| `sergio@demo.lab` | Gerente del área de Residuos |
| `carla@demo.lab` | Gerente de calidad de análisis y laboratorio |
| `patricia@demo.lab` | Jefa de laboratorio |
| `mario@demo.lab` | Gerente de calidad de muestreo |
| `diana@demo.lab` | Gerente de calidad de documentación ISO |
| `auditor@demo.lab` | Auditor externo (solo consulta) |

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
- Catálogos de reactivos, equipos y muestras ligados por ID.
- Exportar a PDF para auditoría y paquete de validación (17025, 7.11.2).
