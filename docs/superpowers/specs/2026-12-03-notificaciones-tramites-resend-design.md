# Notificaciones de trámites por correo — Diseño

## Intención y alcance

Enviar una confirmación por correo al solicitante cuando se registre una radicación virtual o presencial y avisos cuando cambie el estado de un expediente. Si `NOTIFY_ING_EMAIL` está configurado, incluir al ingeniero en copia. No incluir adjuntos ni datos sensibles innecesarios; mostrar CUT, asunto, estado y enlace de seguimiento público.

## Objetivos y límites

- Encolar cada correo en la misma transacción que registra el trámite o movimiento de estado.
- Entregar mediante Resend desde el worker Outbox existente; reintentar los fallos y usar idempotencia del proveedor.
- Enviar al correo de notificación guardado para el solicitante; copia opcional al ingeniero.
- No hacer depender la respuesta HTTP del resultado de entrega del correo.
- No cubrir avisos de pagos ni de otros módulos, ni enviar documentos adjuntos.

## Restricciones actuales

- El backend puede desplegarse como función serverless en Vercel (`backend/src/index.ts`) o como servicio Node/Docker (`backend/src/server.ts`). La entrada serverless no inicia el worker Outbox; `docs/DEPLOY_VERCEL_DEMO.md` documenta que los workers continuos requieren un proceso persistente aparte.
- El outbox existente permite insertar eventos en transacciones de negocio y reintenta fallos hasta el límite configurado.
- La variable `RESEND_API_KEY` está creada en el entorno compartido de Vercel para Production y Preview (según captura del usuario); el valor no se lee ni se copia. El worker persistente fuera de Vercel también debe recibirla, además de `RESEND_FROM` y, opcionalmente, `NOTIFY_ING_EMAIL`.

## Enfoques considerados

1. Envío directo en las rutas: menos piezas, pero los fallos del proveedor pueden dejar avisos sin entregar y el envío queda acoplado a la petición.
2. Outbox transaccional con reintentos: aprovecha el worker actual, evita perder avisos por fallos transitorios y admite idempotencia. **Elegido por el usuario.**

## Diseño elegido

Al insertar cada evento de expediente, crear en la misma transacción un segundo evento exclusivo para correo. Dos procesos con filtros de canal distintos consumen Casilla/SSE y correo, así un fallo o demora de Resend no detiene los otros avisos. El worker de correo consume un evento por transacción. El destino consulta los datos mínimos del expediente/movimiento y envía una confirmación/actualización con clave de idempotencia por evento. El backend serverless solo escribe el outbox; los contenedores persistentes separados lo procesan. Los enlaces usan el host público del frontend. El proceso usa una conexión dedicada miembro de `sigd_worker` con permisos mínimos. Mantener la entrega independiente de la respuesta HTTP y documentar las variables para ambos entornos sin secretos.

## Decisiones pendientes del implementador

Usar el endpoint HTTP de Resend con `fetch` nativo para no sumar dependencias; usar `RESEND_FROM` como remitente requerido. Si falta `RESEND_API_KEY` o `RESEND_FROM`, fallar el destino de correo para conservar el evento reintentable en el outbox sin interrumpir la radicación. Verificar todos los caminos de cambio de estado, incluidas reversiones, antes de cerrar la cobertura.
