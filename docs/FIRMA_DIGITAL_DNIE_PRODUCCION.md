# Puesta en producción: firma digital real con DNIe

**Estado del código:** la pasarela real está implementada. **Estado operativo:** requiere credenciales y servicios institucionales antes de habilitar una firma real. El módulo ya no presenta una firma simulada.

## Flujo real en SIGD

1. El director con perfil vigente abre la bandeja y revisa el PDF oficial en `EN_FIRMA`.
2. SIGD comprueba su facultad, el DNI asociado a su cuenta y el SHA-256 del PDF resguardado en S3.
3. Al seleccionar **Firmar resolución**, el backend crea una sesión temporal de un solo uso y abre el componente web oficial de Firma Perú en la computadora del director.
4. Firma Perú descarga el PDF, detecta el certificado del DNIe en el lector y solicita el PIN en su ventana. El PIN y la clave privada no pasan por SIGD.
5. Firma Perú devuelve el PDF firmado al backend. SIGD exige una firma PAdES válida, confiable, con sello de tiempo y con un número de DNI que coincida con el del director autenticado.
6. Solo después de esa validación SIGD guarda el PDF firmado, registra su SHA-256 y CVD, actualiza la resolución y el expediente, y encola la notificación.
7. Si se cancela, falla el lector, no coincide el DNI o falla la validación, el expediente permanece pendiente de firma.

El lector Bit4id miniLector EVO v2 es el acceso físico a la tarjeta. El navegador no lee directamente el chip: lo hace Firma Perú en la PC donde se inició la operación. El lector por sí solo no sustituye al DNIe con certificado vigente, su driver ni al software oficial.

## Requisitos de la PC del director

- Windows 10 o superior y .NET Framework 4.8 actualizado.
- Microsoft Edge para iniciar el componente web ClickOnce de Firma Perú.
- Aplicación oficial Firma Perú instalada; en la primera invocación puede solicitar completar su instalación.
- Lector inteligente compatible reconocido por Windows, driver de DNIe cuando corresponda y DNIe insertado.
- Certificado de firma vigente y PIN conocido por el director. Nunca se debe ingresar el PIN en formularios de SIGD ni enviarlo por correo o chat.
- Conexión a Internet para que Firma Perú compruebe el estado de los certificados.

Descarga e instrucciones oficiales: [Firmador Firma Perú](https://apps.firmaperu.gob.pe/web/firmador.xhtml), [página RENIEC del DNI electrónico y drivers](https://identidad.reniec.gob.pe/es/dni-electronico) y [manual oficial de integración web](https://resources.firmaperu.gob.pe/documentos/firmador-componente-web.pdf).

## Requisitos institucionales del backend

Las credenciales pertenecen a la entidad y las debe gestionar su responsable de TI. Solicitar a la PCM, desde el correo institucional del responsable autorizado:

1. Credenciales del **Firmador Web Firma Perú** (`client_id`, `client_secret` y `token_url`).
2. Credenciales y despliegue del **Validador Firma Perú** (URL de servicio y credencial).

Trámites y formatos oficiales: [solicitar Firmador Web](https://www.gob.pe/22273-solicitar-acceso-al-firmador-firma-peru-para-entidades-publicas) y [solicitar Validador](https://www.gob.pe/22274-solicitar-acceso-al-validador-de-firmas-digitales-firma-peru-para-entidades-publicas). No hay valores de reemplazo ni credenciales de demostración que habiliten la firma real.

Configurar **solo en el entorno seguro del backend**, nunca en `VITE_*`, el navegador ni el repositorio:

| Variable | Propósito |
| --- | --- |
| `FIRMA_PERU_CLIENT_ID` | Identificador institucional del Firmador Web. |
| `FIRMA_PERU_CLIENT_SECRET` | Secreto institucional del Firmador Web. |
| `FIRMA_PERU_TOKEN_URL` | URL HTTPS entregada para obtener el token del Firmador. |
| `FIRMA_PERU_VALIDATOR_URL` | Origen del servicio institucional Validador Firma Perú, alcanzable desde la API. |
| `FIRMA_PERU_VALIDATOR_CREDENTIAL` | Credencial del Validador. |
| `FIRMA_PERU_PUBLIC_BASE_URL` | Origen HTTPS **de la API SIGD**, no del frontend. Firma Perú lo usa para descargar el PDF y devolver el firmado. |
| `REDIS_URL` | Redis 7 administrado para sesiones temporales de firma. |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Almacenamiento institucional privado de originales y firmados. |
| `DATABASE_URL` | Base institucional usada por el backend. |

No guardar credenciales en Git, en variables del frontend, ni en el chat. Las credenciales deben cargarse en el administrador de secretos del proveedor del backend y protegerse con acceso limitado.

## Despliegue y límite de carga

El callback actual acepta PDFs de hasta 25 MiB. Si la API está alojada en Vercel, la configuración estándar rechaza cuerpos mayores de 4.5 MB. Vercel ofrece un opt-in público de 20 MiB que requiere `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` y memoria Performance de 4 GB, todavía por debajo del máximo actual del callback. Por ello, para admitir el límite completo de 25 MiB, alojar la API en un servicio que acepte ese tamaño; alternativamente, definir y probar un límite inferior compatible con el plan y la configuración real de Vercel. El dominio del frontend puede seguir en Vercel.

La API debe tener HTTPS público, conectividad saliente al Validador, Redis y S3, y tiempo suficiente para descargar, validar y guardar el PDF firmado. `FIRMA_PERU_PUBLIC_BASE_URL` tiene que apuntar al host de esa API.

Las migraciones no se ejecutan al iniciar el backend. Antes de producción, el responsable de base de datos debe revisar las pendientes, respaldo y entorno objetivo. La integración de firma depende como mínimo del esquema y lógica de las migraciones `38_sigd_firma_peru_resolucion.sql` y `39_sigd_worker_resolucion_firmada.sql`; aplicar cambios con el procedimiento autorizado del repositorio, `MIGRATOR_DATABASE_URL` y `npm run migrate -- --apply` desde `backend/`.

## Comprobación de habilitación

1. En la bandeja, el estado de servicios institucionales no debe listar bloqueos.
2. En la PC del director, abre el sistema con Edge, conecta el lector y verifica que Firma Perú lo detecte.
3. Usa primero una resolución de prueba y un certificado habilitado para pruebas; confirma que el PDF descargado conserva su SHA-256 antes de firmar.
4. Firma con el PIN en la aplicación oficial y confirma que SIGD muestra `FIRMADO`, el CVD, la huella SHA-256 y el estado correcto. Comprueba el PDF con el Validador oficial.
5. Recién después de completar esa prueba, habilita el proceso operativo institucional. No firmar documentos reales durante pruebas técnicas.

**No se puede declarar producción habilitada solo porque compile el frontend:** faltan la autorización/credenciales institucionales, la configuración del backend, la base y la prueba en el equipo físico con el lector y DNIe del director.
