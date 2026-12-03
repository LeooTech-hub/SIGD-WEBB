-- Firma Perú: cada borrador oficial debe apuntar a su PDF firmable exacto.
BEGIN;

CREATE TABLE IF NOT EXISTS sigd_doc.secuencia_anual_resolucion (
  anio_fiscal INTEGER PRIMARY KEY CHECK (anio_fiscal > 2000),
  secuencia INTEGER NOT NULL DEFAULT 0 CHECK (secuencia >= 0),
  ultimo_numero_generado VARCHAR(40),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE sigd_doc.resolucion
  ADD COLUMN IF NOT EXISTS documento_adjunto_id UUID,
  ADD COLUMN IF NOT EXISTS cvd VARCHAR(40),
  ADD COLUMN IF NOT EXISTS visto TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS considerandos JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS articulos JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS distribucion JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS contenido_html TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'fk_resolucion_documento_adjunto'
       AND conrelid = 'sigd_doc.resolucion'::regclass
  ) THEN
    ALTER TABLE sigd_doc.resolucion
      ADD CONSTRAINT fk_resolucion_documento_adjunto
      FOREIGN KEY (documento_adjunto_id)
      REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_resolucion_documento_adjunto
  ON sigd_doc.resolucion(documento_adjunto_id)
  WHERE documento_adjunto_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_resolucion_cvd
  ON sigd_doc.resolucion(cvd)
  WHERE cvd IS NOT NULL;

INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
VALUES ('RESOLUCION_DIRECTORAL', 'Resolución directoral oficial', 'pdf', 'application/pdf', 25, TRUE, TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      extension = EXCLUDED.extension,
      mime_type = EXCLUDED.mime_type,
      tamano_maximo_mb = EXCLUDED.tamano_maximo_mb,
      exige_firma = TRUE,
      vigente = TRUE;

-- Evita reiniciar el correlativo si ya hay resoluciones numeradas en producción.
INSERT INTO sigd_doc.secuencia_anual_resolucion (anio_fiscal, secuencia, ultimo_numero_generado)
SELECT anio::INTEGER,
       MAX(numero::BIGINT)::INTEGER,
       'RD-' || anio || '-' || LPAD(MAX(numero::BIGINT)::TEXT, 6, '0')
  FROM (
    SELECT SUBSTRING(numero_borrador FROM '^RD-([0-9]{4})-') AS anio,
           SUBSTRING(numero_borrador FROM '^RD-[0-9]{4}-([0-9]{1,})$') AS numero
      FROM sigd_doc.resolucion
     WHERE numero_borrador ~ '^RD-[0-9]{4}-[0-9]{1,}$'
  ) numeros
 WHERE anio IS NOT NULL AND numero IS NOT NULL
 GROUP BY anio
ON CONFLICT (anio_fiscal) DO UPDATE
  SET secuencia = GREATEST(sigd_doc.secuencia_anual_resolucion.secuencia, EXCLUDED.secuencia),
      ultimo_numero_generado = CASE
        WHEN EXCLUDED.secuencia > sigd_doc.secuencia_anual_resolucion.secuencia
          THEN EXCLUDED.ultimo_numero_generado
        ELSE sigd_doc.secuencia_anual_resolucion.ultimo_numero_generado
      END;

-- Actualiza la descripción de los workflows de titulación sembrados por la
-- migración 14, que todavía mencionaban un proveedor y nivel de firma obsoletos.
UPDATE sigd_doc.workflow_academico
   SET workflow = REPLACE(
                    REPLACE(workflow::TEXT, 'PAdES-BES', 'PAdES'),
                    'Refirma RENIEC',
                    'Firma Perú'
                  )::JSONB
 WHERE workflow::TEXT ILIKE '%PAdES-BES%'
    OR workflow::TEXT ILIKE '%Refirma RENIEC%';

COMMIT;
