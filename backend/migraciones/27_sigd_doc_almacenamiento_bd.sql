-- =============================================================================
-- Migración 27 · Almacenamiento documental fragmentado en BD y unicidad SHA-256
-- =============================================================================
-- Propósito:
--   1. Habilitar almacenamiento documental seguro por fragmentos (chunks BYTEA)
--      en PostgreSQL para entornos serverless sin MinIO/S3 externo (Vercel),
--      respetando el límite de carga HTTP de 4.5 MB por petición hasta 20 MiB.
--   2. Reemplazar la restricción global uq_documento_adjunto_sha(s3_bucket, sha256)
--      por uq_documento_adjunto_expediente_sha(expediente_id, sha256) para
--      permitir presentar el mismo PDF en expedientes distintos sin impedir la
--      deduplicación dentro de un mismo expediente.
--   3. Idempotente y no destructiva.
-- =============================================================================

CREATE TABLE IF NOT EXISTS sigd_doc.carga_documento_chunk (
    carga_id     UUID        NOT NULL
                             REFERENCES sigd_doc.carga_documento (carga_id) ON DELETE CASCADE,
    indice_chunk INTEGER     NOT NULL CHECK (indice_chunk >= 0),
    datos        BYTEA       NOT NULL,
    tamano_bytes INTEGER     NOT NULL CHECK (tamano_bytes > 0),
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_carga_documento_chunk PRIMARY KEY (carga_id, indice_chunk)
);

CREATE INDEX IF NOT EXISTS idx_carga_documento_usuario_estado
    ON sigd_doc.carga_documento (usuario_id, estado);

CREATE INDEX IF NOT EXISTS idx_carga_chunk_carga
    ON sigd_doc.carga_documento_chunk (carga_id, indice_chunk);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conname = 'uq_documento_adjunto_sha'
           AND conrelid = 'sigd_doc.documento_adjunto'::regclass
    ) THEN
        ALTER TABLE sigd_doc.documento_adjunto
            DROP CONSTRAINT uq_documento_adjunto_sha;
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conname = 'uq_documento_adjunto_expediente_sha'
           AND conrelid = 'sigd_doc.documento_adjunto'::regclass
    ) THEN
        ALTER TABLE sigd_doc.documento_adjunto
            ADD CONSTRAINT uq_documento_adjunto_expediente_sha
            UNIQUE (expediente_id, sha256);
    END IF;
END $$;
