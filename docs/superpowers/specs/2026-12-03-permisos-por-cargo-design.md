# Diseño: permisos efectivos según cargo institucional

## Intención

Permitir que Tesorería consulte expedientes de su propia área y corregir los accesos de todos los roles para que cada usuario vea y ejecute únicamente las funciones autorizadas para su cargo, área y perfil activo. El cargo determina qué roles son compatibles y cuál es el predeterminado; RBAC concede acciones y ABAC limita su alcance. La jerarquía institucional solo da facultades supervisoras cuando están concedidas explícitamente.

## Objetivos

- Conceder `EXPEDIENTE_LEER` al rol `TESORERO` sin concederle derivación, resolución ni administración.
- Autorizar la bandeja por permiso efectivo de lectura; los roles sin ese permiso siguen sin acceder.
- Aplicar el alcance ABAC a filas, contadores, detalle, documentos adjuntos y descargas; Tesorería queda limitada a su área.
- Revisar todos los cargos y roles vigentes en `cargo_rol` y `rol_permiso`, cerrar omisiones demostrables con el catálogo vigente y conservar el principio de mínimo privilegio.
- Permitir acciones supervisoras a la Dirección solo cuando `rol_permiso` las conceda explícitamente; no heredar permisos por tener mayor rango o título.
- Diferenciar el registro virtual de la bandeja interna para que `/tramite` no parezca la lista de expedientes.

## Fuera de alcance

- Conceder a Tesorería lectura global, derivación o resolución de expedientes.
- Cambiar los roles ni el alcance de cuentas actuales por inferencia a partir de su cargo; una migración de permisos de rol sí aplica a los perfiles activos de ese rol.
- Inventar nuevas capacidades institucionales o cambiar el flujo de Tesorería y las rutas de atención.
- Cambiar la pantalla de registro ciudadano `/tramite`; la bandeja interna es `/expedientes`.

## Enfoques considerados

1. **Excepción puntual de rol.** Añadir `TESORERO` a la lista de roles de la bandeja y concederle lectura. Rápido, pero mantiene dos fuentes de autorización y no aplica el alcance del área de forma segura.
2. **Permisos RBAC y alcance ABAC desde la matriz existente (elegido).** Autorizar por `EXPEDIENTE_LEER`, resolver el área a partir del perfil autenticado y aplicar el alcance a filas y contadores. Completar la relación cargo-rol donde el catálogo actual la respalde. Mantiene mínimo privilegio y evita acceso global accidental.
3. **Permisos definidos en código por cargo.** Sería una tercera fuente paralela a `rol_permiso` y `cargo_rol`, difícil de administrar y auditar; descartado.

## Decisiones y llamadas de implementación

- El perfil activo y sus permisos son la fuente de autorización; no hay excepciones a la bandeja basadas en nombres de rol.
- La cuenta Tesorería lee solo expedientes con `area_actual_id` igual al área de Tesorería y solo obtiene lectura por este cambio.
- La consulta de listado debe derivar autorización y alcance del actor autenticado, nunca aceptar como autoridad un `areaId` libre enviado por el cliente.
- Los contadores deben usar los mismos filtros de alcance que las filas; no se deben filtrar filas y dejar conteos globales.
- Las consultas y descargas protegidas por `EXPEDIENTE_LEER` también verifican el acceso del actor al expediente específico para evitar acceso global a archivos.
- La migración será idempotente y aditiva para el permiso de lectura del rol `TESORERO`.
- La matriz de cargos usará exclusivamente cargos y roles vigentes ya definidos. Las relaciones que no puedan deducirse de la configuración vigente se dejarán sin cambios y se documentarán, en vez de asignar privilegios supuestos.
- Se preservan las asignaciones RBAC y los alcances actuales de cuentas existentes; los permisos nuevos del rol aplican a quienes ya tengan activo ese rol.
- Los perfiles de mayor autoridad conservan solo la supervisión y autoridad institucional configuradas expresamente; el título no concede privilegios tácitos.

## Restricciones

- La identidad, el perfil activo, el rol, el área y el alcance se resuelven en backend desde la sesión verificada.
- Si la cuenta activa como `TESORERO` no tiene una asignación vigente a Tesorería, no se le muestra información de expedientes hasta que la asignación se regularice.
- El cliente oculta enlaces por permisos, pero el servidor sigue siendo la autoridad de acceso.
- Hay cambios del usuario sin relación con este trabajo en el árbol actual; deberán preservarse.

## Criterio de resultado

Un perfil `TESORERO` activo y asignado a Tesorería ve la bandeja y solo lee expedientes de Tesorería, incluidos sus documentos y descargas.

Mesa de Partes ve la bandeja autorizada a su rol; el enlace de registro ciudadano se distingue del acceso a la bandeja.

Cada cargo vigente ofrece sus roles compatibles y su rol predeterminado; los permisos y alcances del rol son los concedidos por las matrices RBAC/ABAC. Perfiles sin `EXPEDIENTE_LEER` no acceden a expedientes; las acciones de derivar, resolver, firmar, Tesorería y administración siguen protegidas por sus permisos específicos y alcance.

El perfil `DIRECTOR` conserva solo la supervisión y autoridad institucional configuradas expresamente; el título no concede privilegios tácitos.
