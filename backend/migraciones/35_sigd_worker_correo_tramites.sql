-- Permisos mínimos para resolver el destinatario y estado del correo del trámite.
-- La entrega por correo usa el rol de worker, nunca las credenciales de la API.
GRANT USAGE ON SCHEMA sigd_rut TO sigd_worker;

GRANT SELECT (correo_notificacion, nombre_solicitante)
    ON sigd_tra.expediente TO sigd_worker;
GRANT SELECT (expediente_id, asunto)
    ON sigd_doc.expediente TO sigd_worker;
GRANT SELECT (expediente_id, id_movimiento, estado_nuevo, secuencia, fecha_hora)
    ON sigd_rut.movimiento_tramite TO sigd_worker;
GRANT SELECT (expediente_id, id_movimiento, estado_nuevo, secuencia, fecha_hora)
    ON sigd_rut.movimiento_compensatorio TO sigd_worker;
