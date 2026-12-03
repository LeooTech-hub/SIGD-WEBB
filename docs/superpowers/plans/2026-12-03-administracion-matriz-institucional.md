# Plan: matriz institucional en Administración

## Archivos y responsabilidades

- Crear `backend/migraciones/34_sigd_matriz_institucional.sql`: columna, catálogo faltante y relaciones idempotentes.
- Actualizar `backend/src/domains/organicore/usuariosAdmin.service.ts` y su respuesta DTO para publicar el perfil asociado al cargo.
- Actualizar `frontend/src/types/usuarioAdmin.ts`, `UserCreateModal.tsx` y `UserEditModal.tsx` para mostrar perfil institucional y rol RBAC por separado.
- Actualizar pruebas de migración, servicio y formularios.

## Tareas

### 1. Migración

- [x] Añadir una prueba que exija la columna `rol_institucional` y las ocho parejas de matriz.
- [x] Ejecutar la prueba y confirmar el fallo esperado.
- [x] Crear migración idempotente con cinco cargos faltantes, los ocho perfiles institucionales, relaciones Área–Cargo y asignaciones RBAC mínimas para los cargos nuevos.
- [x] Ejecutar prueba de migración.
- [x] Aplicar al proyecto Supabase `SIGD-WEBB` y verificar las ocho filas mediante consulta SQL.

### 2. API de catálogos

- [x] Añadir prueba que verifique que la consulta de cargos entrega `rolInstitucional`.
- [x] Ejecutar y confirmar fallo esperado.
- [x] Exponer `rol_institucional` en la consulta backend y DTO.
- [x] Ejecutar pruebas y typecheck del backend.

### 3. Formularios de usuarios

- [x] Actualizar prueba para distinguir “Rol institucional” de “Rol de acceso al sistema”.
- [x] Ejecutar y confirmar fallo esperado.
- [x] Mostrar el rol institucional derivado del cargo como solo lectura en alta y edición; renombrar el selector RBAC sin cambiar su payload.
- [x] Ejecutar pruebas focalizadas y typecheck/build del frontend.

### 4. Cierre

- [x] Revisar diff y estado Git.
- [x] Ejecutar suites backend y frontend solicitadas por el encargo original.
- [ ] Confirmar en producción que la matriz y formularios muestran los ocho perfiles.
