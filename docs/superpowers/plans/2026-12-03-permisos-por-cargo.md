# Permisos por cargo y área: Implementation Plan

> **For agentic workers:** Implementar en esta sesión sobre el checkout existente y preservar cambios ajenos. Los pasos son incrementales y verificables por inspección de código y compilación; no añadir ni ejecutar pruebas automatizadas en esta tarea.

**Goal:** Alinear las funciones visibles y ejecutables con los permisos RBAC y el alcance ABAC del cargo y perfil activo, incluyendo acceso de lectura de Tesorería solo sobre sus expedientes.

**Architecture:** La base de datos mantiene `cargo_rol` como compatibilidad y rol predeterminado, `rol_permiso` como acciones permitidas y `usuario_rol.alcance` como alcance efectivo. El backend obtiene perfil y área desde la sesión validada; la lista, documentos y descargas verifican permiso y alcance del mismo perfil activo. El título institucional no concede permisos implícitos.

**Tech Stack:** TypeScript, Express, React, PostgreSQL, SQL idempotente.

**Spec:** `docs/superpowers/specs/2026-12-03-permisos-por-cargo-design.md`

## Global Constraints

- No reasignar roles ni alcances de cuentas actuales por inferencia de cargo.
- `TESORERO` obtiene lectura de expedientes solo dentro de Tesorería; no obtiene derivación, resolución ni administración.
- Todo acceso a expedientes usa el perfil activo validado en el servidor.
- El título o rango no otorga privilegios que no estén asignados explícitamente.
- Preservar cambios preexistentes no relacionados en el árbol de trabajo.
- No añadir ni ejecutar pruebas automatizadas en esta tarea.

## Review Focus

- Perfil sin área vigente: acceso a bandeja, documentos y descargas debe fallar cerrado.
- Rol activo de área con asignación de alcance global en otro perfil: no debe heredar el alcance del otro rol.
- Perfil `TESORERO`: filas, contadores, detalles y descargas deben limitarse a Tesorería.
- Perfil `MESA_PARTES`: puede abrir su bandeja y mantener sus acciones explícitas de recepción y derivación.
- Perfil `DIRECTOR` y `SUPER_ADMIN`: conservar únicamente las facultades explícitas actuales, sin debilitar el alcance de expedientes.

---

### Task 1: Alinear el catálogo de permisos y cargos vigentes

**Files:**
- Create: `backend/migraciones/35_sigd_permisos_expedientes_por_cargo.sql`
- Inspect: `backend/migraciones/32_sigd_usuarios_rbac_abac.sql`
- Inspect: `backend/migraciones/34_sigd_matriz_institucional.sql`

**Interfaces:**
- The migration adds `EXPEDIENTE_LEER` to `TESORERO` without removing its existing Tesorería permissions.
- Existing `cargo_rol` and `rol_permiso` entries for other roles stay authoritative; add only catalog-backed missing defaults, using conflict-safe SQL.

- [x] Confirm the canonical codes and current mapping for every active cargo and role from migrations 32 and 34; those migrations already cover the defined positions.
- [x] Add the missing read permission to `TESORERO` idempotently; preserve its current `tesoreria:*` permissions.
- [x] No missing active cargo-to-role defaults were found in the current catalog, so no role assignments were inferred or overwritten.
- [x] Review the final SQL diff for duplicate assignments or any grant of `GLOBAL`, derivation, resolution, signature, or administration to a non-authorized role.

### Task 2: Enforce active-profile permissions and area scope in RutaDoc

**Files:**
- Modify: `backend/src/domains/rutadoc/rutadoc.types.ts`
- Modify: `backend/src/domains/rutadoc/rutadoc.service.ts`
- Modify: `backend/src/domains/rutadoc/rutadoc.controller.ts`
- Modify: `backend/src/domains/rutadoc/rutadoc.repository.ts`
- Modify: `backend/src/domains/rutadoc/rutadoc.cursor.ts`
- Modify: `backend/src/create-app.ts`

**Interfaces:**
- Extend `ActorRutaDoc` with the effective active role, `alcance`, and authenticated `areaId`/`areaPath` needed for server-side list scoping.
- `ServicioRutaDoc.listar(filtros, actor)` requires `EXPEDIENTE_LEER` and applies that actor's effective scope before querying.
- The public request `areaId` remains a narrowing filter only; it cannot widen the actor's authorized scope.

- [x] Resolve actor role, permission, scope, and area from `cuentaActual` in the verified session.
- [x] Replace the hard-coded `ROLES_BANDEJA` allow list with the explicit `EXPEDIENTE_LEER` permission.
- [x] Apply `AREA`, `SUBAREAS`, and `GLOBAL` scope consistently to listed rows and counts, and reject area filters outside the actor's scope.
- [x] Include the authenticated area/scope in the cursor fingerprint so a cursor cannot be reused across profiles or changed scopes.
- [x] Ensure an area-scoped user with missing area/path sees no institutional records and cannot read global counters.
- [x] Confirm the migrated query still uses existing pagination, dates, search, and state filters.

### Task 3: Apply the same profile boundary to records and document access

**Files:**
- Modify: `backend/src/domains/docucore/docucore.security.ts`
- Modify: `backend/src/domains/docucore/docucore.router.ts`
- Modify: `backend/src/domains/docucore/firma.controller.ts`
- Modify: `backend/src/domains/docucore/resoluciones.controller.ts`
- Modify: `backend/src/core/storage/storage.router.ts`
- Modify: `backend/src/core/auth/jwt.service.ts`
- Modify: `backend/src/create-app.ts`

**Interfaces:**
- Extend `verificarAccesoExpediente(pool, usuarioId, expedienteId, rolActivo)` to evaluate only the active profile's organizational assignment and scope (while preserving applicant ownership).
- Resource-scoped document-download tokens carry the role active when issued; expired or mismatched access fails closed.

- [x] Pass the validated active role to every access check in RutaDoc, DocuCore, storage, signature, and resolution paths.
- [x] Remove authorization branches that treat any other active account role as authority for the currently selected profile.
- [x] Require `EXPEDIENTE_LEER` and same-area/subtree/global access for listing document metadata and issuing attachment download URLs.
- [x] Validate the expediente behind an attachment download before returning a signed URL; keep citizen ownership and casilla-specific document access intact.
- [x] Preserve specific action permissions (`EXPEDIENTE_DERIVAR`, `EXPEDIENTE_RESOLVER`, `FIRMA_FIRMAR`) independently of read permission.

### Task 4: Distinguish registration from the institutional inbox

**Files:**
- Modify: `frontend/src/components/HeaderInstitucional.tsx`

- [x] Rename the `/tramite` navigation item to `Registrar trámite`; `/expedientes` remains labeled `Expedientes` to preserve its established name.
- [x] Keep the inbox link hidden unless the validated permission list includes `EXPEDIENTE_LEER`; keep the registration route's existing behavior.

### Task 5: Verify the implementation without automated tests

**Files:**
- Inspect all changed files and the new migration.

- [x] Review the final diff to confirm no unrelated user changes were modified.
- [x] Frontend and backend type checks pass; test scripts were not run.
- [x] Inspect migration ordering/idempotence and confirm the deployment applies migration 35 before using the new permission.
- [x] Report the required deployment migration and limitations around existing user area assignments.
