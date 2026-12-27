# Propuesta de esquema: biblioteca documental de Knowledge (SIN migración creada)

El responsable de migraciones numerará esta propuesta (posterior a 0111). Se aplica a la BD de cada empresa.
Las entradas derivadas usan la tabla existente `knowledge_entries` (sin columnas nuevas): `origin='imported'`, `kind='document'`,
`source='document:<id>'`, `source_ref='<id>:<sección>'`, `status='pending_review'`, `level=NULL`.

```sql
CREATE TABLE knowledge_documents (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name             VARCHAR(200) NOT NULL,
  mime             VARCHAR(120) NOT NULL,
  size_bytes       INT UNSIGNED NOT NULL,
  sha256           CHAR(64) NOT NULL,
  file_key         VARCHAR(255) NOT NULL,            -- clave en el FileStore (categoría `internal`, privada)
  state            ENUM('pending_scan','scanned_clean','extracting','pending_review','published','quarantined','error') NOT NULL DEFAULT 'pending_scan',
  attempts         TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at  BIGINT NULL,                       -- epoch ms
  reason           VARCHAR(80) NULL,                  -- código corto, nunca texto del documento
  scan_signature   VARCHAR(120) NULL,
  entry_ids        JSON NOT NULL,                     -- ids de knowledge_entries derivadas
  sections         SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_by       INT NULL,
  reviewed_by      INT NULL,
  created_at       BIGINT NOT NULL,
  updated_at       BIGINT NOT NULL,
  revoked_at       BIGINT NULL,
  KEY idx_kd_state (state, next_attempt_at),
  KEY idx_kd_sha (sha256)                            -- duplicados: comprobar sha256 solo entre NO revocados
);

CREATE TABLE knowledge_document_sections (            -- previsualización; se vacía al revocar
  document_id INT UNSIGNED NOT NULL,
  idx         SMALLINT UNSIGNED NOT NULL,
  title       VARCHAR(200) NOT NULL,
  body        MEDIUMTEXT NOT NULL,
  PRIMARY KEY (document_id, idx)
);
```

Notas:
- Los puertos `DocumentStore`/`FileStore` tienen implementación en memoria (`memory.ts`); faltan los adaptadores SQL y de almacenamiento real.
- `ScanStore`/`ScanWorker` de `_core/files/scan` hoy solo cubren adjuntos de soporte (y WhatsApp media); NO cubren ficheros de empresas.
  Hay que cablear un `DocumentScanner` (adaptador de `ClamdScanner`: clean→clean, infected→infected, error→«unavailable» si `health().up` es falso, «error» si no) y llamar a `DocumentService.processDue()` desde un worker.
- Sin tablas, el adaptador debe lanzar `KnowledgeNotInstalled`, como el resto del módulo.
