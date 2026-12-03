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
- `HOST_PUBLICO=https://sigd.iestp-suiza.edu.pe`: host de callbacks públicos del backend.

No se deben copiar valores ficticios de los archivos `.env.example` a Vercel. Las migraciones no se ejecutan al iniciar la función: se aplican manualmente y una sola vez con `MIGRATOR_DATABASE_URL` después de crear la base de datos.

## Notificaciones por correo desde un worker persistente

La función Express de Vercel no ejecuta el poller del Outbox. El endpoint encola las radicaciones y cambios de estado en PostgreSQL, pero esos eventos solo se procesan si se despliega un worker de larga ejecución fuera de Vercel, conectado a la misma base de datos.

El repositorio incluye dos consumidores Docker separados. Para actualizar una instalación existente, detén primero los workers/pollers antiguos (podrían marcar los nuevos eventos de correo como procesados sin enviarlos); luego aplica las migraciones y reemplázalos por los consumidores actualizados antes de desplegar la API que empieza a duplicar eventos para correo.

En ese host, prepara una cuenta de PostgreSQL miembro del rol `sigd_worker`, configura las variables de ejecución y aplica las migraciones `27_sigd_auth_casilla_outbox.sql` y `35_sigd_worker_correo_tramites.sql`. Después despliega los dos consumidores:

```sh
docker compose -f docker-compose.prod.yml --profile outbox up --build outbox-worker outbox-email-worker
```

Configura en ese host `OUTBOX_DATABASE_URL`, `RESEND_API_KEY`, `RESEND_FROM`, `FRONTEND_PUBLICO_URL=https://sigd.leotechweb.com` (dominio público del frontend) y, si el ingeniero debe recibir copia, `NOTIFY_ING_EMAIL`. `OUTBOX_DATABASE_URL` es obligatorio y debe usar una cuenta de conexión dedicada miembro de `sigd_worker`; la migración 35 otorga solo los permisos de lectura que Casilla y el correo requieren. La cuenta de conexión no debe ser `sigd_app`. `RESEND_FROM` debe ser una dirección de un dominio verificado en Resend. La dirección de prueba `onboarding@resend.dev` sirve para pruebas limitadas y no para enviar a todos los solicitantes. La clave que aparece en las variables compartidas de Vercel no se transfiere a un contenedor externo: agrega la misma clave como secreto en el host del worker. No la guardes en el repositorio ni en el frontend.

Compose arranca un worker para Casilla/SSE y otro limitado a los correos (lote 1), para que una caída de Resend no detenga los otros avisos. Si el API serverless de Vercel sigue siendo el backend principal, los eventos en tiempo real SSE requieren además un servidor/bridge persistente con clientes conectados.

Los errores de Resend se registran en el proceso externo, no en Vercel. En Docker se consultan con `docker compose -f docker-compose.prod.yml logs -f outbox-email-worker`; el detalle de rechazo del proveedor se puede verificar en la sección Emails/Logs de Resend.

Resend conserva las claves de idempotencia durante 24 horas. Los reintentos automáticos configurados quedan dentro de esa ventana; si un evento `FALLIDO` se reencola manualmente después de 24 horas, podría enviarse un duplicado.

## Importación en Vercel

1. Importar la rama `F_BARTRA` como **dos proyectos individuales**; no importar el monorepo como Services.
2. Para el frontend, elegir **Import single project** en la fila `frontend` y verificar que el directorio raíz sea `frontend`.
3. Repetir para `backend`, con directorio raíz `backend`.
4. Configurar las variables de entorno de producción antes de desplegar.
5. Añadir los dominios `sigd.leotechweb.com` al frontend y `api.sigd.leotechweb.com` al backend. Copiar en Cloudflare los registros DNS exactos que indique Vercel; conservar intactos los registros actuales del dominio raíz y del correo.

## Alcance de la demostración

La API de peticiones HTTP puede ejecutarse como función Express. Los workers continuos y la entrega realtime no quedan activos con esta entrada serverless. Si la exposición debe demostrar también Outbox/realtime, se necesita desplegar un worker persistente aparte o convertirlo a un trabajo programado con una frecuencia compatible con el plan. El estado `READY` requiere que PostgreSQL, Redis y S3 estén configurados y accesibles.
