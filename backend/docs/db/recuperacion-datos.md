# Instalación y recuperación de datos

`npm run migrate -- --apply` aplica todos los scripts obligatorios por nombre completo,
en orden léxico y bajo el advisory lock y ledger existentes. El arranque de la
API no ejecuta migraciones ni recuperaciones (`MIGRATE_ON_BOOT=false`).

Los archivos históricos `36_sigd_usuarios_ficticios.sql` y
`37_sigd_credenciales_ficticias_hash.sql` recuperan un conjunto específico de cuentas de
un entorno anterior; no son requisitos de una instalación limpia. Se conservan sin
renombrar ni editar. `src/db/data-recovery.ts` declara exclusivamente estos dos archivos
y fija sus hashes originales. Cualquier otro SQL sigue siendo obligatorio.

En modo normal se informa expresamente que esos procedimientos no se ejecutaron y no
se inserta una fila de aplicación para ellos. Si ya están en `public.sigd_migraciones`,
se comprueba el checksum y se conserva la fila completa, sin volver a ejecutarlos.
Nunca se alteran hashes del ledger para aceptar un archivo diferente.

## Recuperación excepcional (solo con autorización sobre la base elegida)

No ejecutar este procedimiento durante despliegues normales. Requiere mantenimiento
coordinado, respaldo verificado y autorización específica del responsable de los datos.
Los SQL históricos restablecen credenciales de demostración, reactivan cuentas,
revocan sesiones y cambian el tratamiento de la cuenta semilla. No son un mecanismo
para recuperar cuentas reales ni para instalar un sistema con datos ajenos.

La herramienta no selecciona una base automáticamente: exige `MIGRATOR_DATABASE_URL`
explícita. Para el conjunto histórico autorizado, el operador debe invocar:

```sh
npm run migrate -- --apply --recover-data=cuentas-ficticias --confirm-recovery
```

La selección y confirmación se validan antes de abrir conexiones. Después de aplicar
los scripts estructurales se abre una transacción propia para el grupo de recuperación,
manteniendo el advisory lock del migrador. Esto evita que los BEGIN/COMMIT internos de
SQL estructurales históricos rompan la atomicidad de la recuperación. Se bloquea la
escritura de cuentas y se verifica que
existan exclusivamente las 14 identidades del procedimiento (se admite su usuario
anterior o posterior para soportar una recuperación parcialmente aplicada en el
historial). Las precondiciones internas originales siguen activas. Un error revierte
todos los cambios de recuperación y sus nuevos registros del ledger, sin deshacer las
migraciones estructurales ya confirmadas. Los procedimientos ya registrados no
se repiten. El modo normal nunca activa una recuperación por contar 14 cuentas.

## Regresiones aisladas

GitHub Actions ejecuta `tests/integration/db/data-recovery.test.ts` con PostgreSQL 18
descartable y migraciones canónicas. Cubre instalación limpia sin cuentas añadidas,
preservación de datos e historial, rechazo de conjuntos incompatibles, recuperación
explícita con un fixture representativo y checksums alterados. El fixture de recuperación
solo existe en ese escenario; no se siembra en instalaciones limpias ni en el smoke.
La API, el frontend, Casilla y el smoke Docker se validan con el modo normal.

No se consultó ni modificó ninguna base persistente para preparar este cambio.
