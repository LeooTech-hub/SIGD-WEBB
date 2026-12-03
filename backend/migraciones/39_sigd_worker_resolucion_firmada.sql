-- Lectura mínima para entregar por Casilla la resolución firmada de Firma Perú.
-- No concede escritura ni acceso a credenciales, sesiones o acuses.
GRANT SELECT (expediente_id, numero_borrador, documento_adjunto_id, estado, firmado_en, creado_en)
  ON sigd_doc.resolucion TO sigd_worker;
GRANT SELECT (estado)
  ON sigd_doc.firma_digital_documento TO sigd_worker;
