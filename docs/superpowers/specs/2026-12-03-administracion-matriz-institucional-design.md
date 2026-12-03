# Diseño: matriz institucional en Administración

## Intención

Agregar a Administración la matriz de ocho asignaciones Área–Cargo–Rol institucional de la imagen, disponible durante el alta y edición de usuarios.

## Alcance y restricciones

- Guardar la etiqueta institucional como dato del catálogo de cargos.
- Completar los cargos y relaciones Área–Cargo faltantes de forma idempotente.
- Mantener separado el perfil institucional del rol técnico que concede permisos.
- Mostrar el campo institucional derivado del cargo; mantener el selector de RBAC con etiqueta “Rol de acceso al sistema”.
- No reasignar roles ni modificar permisos de usuarios ya existentes.

## Enfoques considerados

1. Reutilizar `rol_sistema`: descartado porque mezcla perfiles de puesto con seguridad y sus códigos están restringidos.
2. Crear catálogos y relaciones independientes para roles institucionales: descartado porque la imagen asigna un único perfil institucional por cargo y una tabla adicional agregaría mantenimiento sin necesidad actual.
3. Añadir `rol_institucional` al catálogo `sigd_org.cargo` y derivarlo en la interfaz: elegido por mantener la relación uno-a-uno declarada en la matriz y no alterar RBAC.

## Datos acordados

Dirección General: Director General → Director; Asistente de Dirección → Asistente.
Tesorería: Tesorero → Responsable de Tesorería; Cajero → Operador de Tesorería.
Mesa de Partes: Jefe de Mesa de Partes → Supervisor; Asistente de Mesa de Partes → Operador de Mesa de Partes.
Secretaría Académica: Secretario Académico → Responsable de Secretaría; Asistente Académico → Operador de Secretaría.

Los permisos del sistema permanecen mapeados a los roles RBAC de mínimo privilegio ya disponibles. El perfil institucional solo describe la función organizacional.

## Validación

Pruebas de migración idempotente, respuesta del catálogo backend, representación del campo en los formularios y preservación del rol RBAC seleccionado; verificación SQL de las ocho filas en la instancia correcta.
