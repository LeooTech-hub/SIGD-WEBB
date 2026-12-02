# Despliegue de demostración en Vercel

Esta guía prepara el monorepo para publicar el frontend Vite y la API Express como proyectos Vercel independientes desde la rama `F_BARTRA`.

## Frontend

- Proyecto: `sigd-web-front`
- Directorio raíz: `frontend`
- Preset: Vite
- Comando de instalación: `npm install`
- Comando de compilación: `npm run build`
- Directorio de salida: `dist`
- Variable de entorno de producción:
  - `VITE_API_BASE_URL=https://api.sigd.leotechweb.com/api`
  - `VITE_ENABLE_MOCKS=false`

`frontend/vercel.json` mantiene las rutas de React Router funcionando al abrir o recargar una página interna.

## Backend

- Proyecto: `sigd-web-backend`
- Directorio raíz: `backend`
- Preset: Express
- Comando de instalación: `npm install`
- Comando de compilación: `npm run build`
- Directorio de salida: dejar el valor automático del preset Express.

La entrada `backend/src/index.ts` exporta la aplicación Express como función. No inicia `server.ts`, los procesos de sondeo, el listener de PostgreSQL ni el worker Outbox; esos procesos de larga duración no deben arrancarse dentro de cada instancia serverless.

Variables necesarias para que la API responda en producción:

- `DATABASE_URL`: conexión PostgreSQL del usuario de runtime, con TLS según el proveedor.
- `AUTH_JWT_SECRET`: secreto aleatorio de al menos 32 caracteres.
- `CORS_ORIGIN=https://sigd.leotechweb.com`
- `REDIS_URL`: Redis administrado para sesiones efímeras de firma.
- `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`: almacenamiento externo compatible con S3.
- `REFIRMA_WEBHOOK_SECRET`: solo si se habilita el flujo de callback de Refirma.

No se deben copiar valores ficticios de los archivos `.env.example` a Vercel. Las migraciones no se ejecutan al iniciar la función: se aplican manualmente y una sola vez con `MIGRATOR_DATABASE_URL` después de crear la base de datos.

## Importación en Vercel

1. Importar la rama `F_BARTRA` como **dos proyectos individuales**; no importar el monorepo como Services.
2. Para el frontend, elegir **Import single project** en la fila `frontend` y verificar que el directorio raíz sea `frontend`.
3. Repetir para `backend`, con directorio raíz `backend`.
4. Configurar las variables de entorno de producción antes de desplegar.
5. Añadir los dominios `sigd.leotechweb.com` al frontend y `api.sigd.leotechweb.com` al backend. Copiar en Cloudflare los registros DNS exactos que indique Vercel; conservar intactos los registros actuales del dominio raíz y del correo.

## Alcance de la demostración

La API de peticiones HTTP puede ejecutarse como función Express. Los workers continuos y la entrega realtime no quedan activos con esta entrada serverless. Si la exposición debe demostrar también Outbox/realtime, se necesita desplegar un worker persistente aparte o convertirlo a un trabajo programado con una frecuencia compatible con el plan. El estado `READY` requiere que PostgreSQL, Redis y S3 estén configurados y accesibles.
