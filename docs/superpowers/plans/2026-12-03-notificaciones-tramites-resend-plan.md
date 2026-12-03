# Notificaciones de trámites con Resend — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar por Resend correos al solicitante al registrar un trámite y al cambiar su estado, con copia opcional al ingeniero.

**Architecture:** Usar el outbox transaccional existente con un evento separado por canal para que Resend y Casilla/SSE mantengan sus propios reintentos. El dispatcher de correo resuelve los datos mínimos del expediente/movimiento y envía por la API HTTP de Resend con idempotencia por evento. Añadir el evento faltante para reversiones y documentar el entorno de ejecución.

**Tech Stack:** Node.js 24, TypeScript, Express, PostgreSQL, `fetch` nativo y API HTTP de Resend.

**Spec:** `docs/superpowers/specs/2026-12-03-notificaciones-tramites-resend-design.md`

## Global Constraints

- Nunca incluir la API key en código, logs, ejemplos con valor real ni frontend.
- No adjuntar documentos ni datos sensibles; mostrar CUT, asunto, estado y enlace público de seguimiento.
- No hacer fallar ni deshacer la radicación porque el correo no se entregue.
- Respetar el outbox y la idempotencia de Resend para reintentos.
- `RESEND_API_KEY` debe estar disponible en el proceso backend/worker; `RESEND_FROM` identifica un remitente verificado y `NOTIFY_ING_EMAIL` es opcional.

## Review Focus

- Secret ausente: el proceso no filtra la clave ni revela valores y el trámite sigue su flujo.
- Resend devuelve error o vence el tiempo de espera: el evento conserva el camino de reintentos del worker.
- Resend acepta el mensaje pero el worker reintenta: la misma clave de idempotencia no duplica el correo.
- `NOTIFY_ING_EMAIL` ausente o igual al solicitante: no genera CC duplicada.
- Reversión administrativa: registra el cambio de estado y también deja un aviso en outbox.

---

### Task 1: Cliente de correo Resend y destino de outbox

**Files:**
- Create: `backend/src/audit/resend-mailer.ts`
- Create: `backend/tests/unit/audit/resend-mailer.spec.ts`
- Create: `backend/tests/unit/audit/despachador-notificaciones.spec.ts`
- Modify: `backend/src/audit/despachador-notificaciones.ts`
- Modify: `backend/.env.example`

**Interfaces:** El destino recibe el `EventoPendiente` y usa `PoolClient` para resolver el correo del expediente desde su ID. El mailer recibe `{ to, cc?, subject, html, text, idempotencyKey }` y lanza error ante fallos HTTP o timeout.

- [x] **Step 1: Implementar el mailer HTTP Resend con prueba unitaria de éxito, errores HTTP, timeout, CC opcional e idempotency header.**
- [x] **Step 2: Desde `backend/`, ejecutar `npm run test:unit -- tests/unit/audit/resend-mailer.spec.ts` y comprobar el fallo esperado antes de implementar.**
- [x] **Step 3: Implementar el mínimo mailer con `fetch`, `RESEND_API_KEY`, `RESEND_FROM` y `Idempotency-Key`; sin dependencias nuevas.**
- [x] **Step 4: Integrar el destino al dispatcher para `ExpedienteRadicado` y eventos de cambio de estado, con contenido mínimo y `NOTIFY_ING_EMAIL` opcional.**
- [x] **Step 5: Desde `backend/`, reejecutar `npm run test:unit -- tests/unit/audit/resend-mailer.spec.ts` y confirmar que los errores del proveedor se propagan al outbox para reintento.**

### Task 2: Aviso transaccional de reversiones

**Files:**
- Modify: `backend/src/audit/evento-outbox.repository.ts`
- Modify: `backend/src/domains/rutadoc/rutadoc.reversion.service.ts`
- Modify: `backend/tests/unit/domains/rutadoc/reversion.spec.ts`

**Interfaces:** `insertarEvento` aceptará `correlationId` explícito opcional; la reversión insertará un evento con agregado `Expediente`, tipo `ExpedienteEstadoRevertido` y payload con `expediente_id` y `movimiento_id`.

- [x] **Step 1: Agregar prueba de que una reversión exitosa genera el evento outbox dentro de la transacción.**
- [x] **Step 2: Desde `backend/`, ejecutar `npm run test:unit -- tests/unit/domains/rutadoc/reversion.spec.ts` y observar el fallo esperado.**
- [x] **Step 3: Insertar el evento de forma atómica con la reversión, propagando el correlation ID.**
- [x] **Step 4: Desde `backend/`, reejecutar `npm run test:unit -- tests/unit/domains/rutadoc/reversion.spec.ts` y confirmar que idempotencia/rollback existentes siguen cubiertos.**

### Task 3: Configuración y documentación de despliegue

**Files:**
- Modify: `.env.example`
- Modify: `docker-compose.prod.yml`
- Modify: `backend/.env.example`
- Modify: `docs/DEPLOY_VERCEL_DEMO.md`
- Create: `backend/migraciones/35_sigd_worker_correo_tramites.sql`

- [x] **Step 1: Documentar `RESEND_API_KEY`, `RESEND_FROM` verificado y `NOTIFY_ING_EMAIL` como valores solo backend.**
- [x] **Step 2: Añadir en Docker Compose consumidores separados para Casilla/SSE y correo, con lotes independientes, conexión dedicada `sigd_worker` y variables de Resend solo en el proceso de correo.**
- [x] **Step 3: Documentar que la función backend en Vercel solo escribe eventos y que se necesita desplegar el worker persistente fuera de Vercel; configurar allí las mismas variables secretas además de las de Vercel.**

### Task 4: Verificación de integración

**Files:**
- Modify: `backend/tests/unit/domains/tramicore/registro-persistencia.spec.ts`
- Modify: `backend/tests/unit/domains/tramicore/ventanilla.spec.ts`
- Modify: `backend/tests/unit/domains/rutadoc/derivaciones.spec.ts`
- Modify: `backend/tests/unit/domains/corelink/outbox-casilla.spec.ts`

- [x] **Step 1: Asegurar que radicación virtual, presencial y cada cambio normal de estado conservan los eventos que consume el mailer.**
- [x] **Step 2: Probar dispatch del correo, el uso del estado/CUT, el CC opcional y errores que permanecen reintentables.**
- [x] **Step 3: Desde `backend/`, ejecutar `npm run typecheck` y `npm run test:unit`; corregir fallos atribuibles al cambio.**
- [x] **Step 4: Revisar el diff y confirmar que no hay secretos en archivos versionados.**
