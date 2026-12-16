-- Elephant Connect · Telefonía — configuración PRIVADA del programa de socios del proveedor (aditiva).
--   telephony_partner_program: una fila por proveedor con el documento de configuración CIFRADO (AES-256-GCM, llavero del
--     registro; REGISTRY_KEYS). Contiene el enlace personalizado de socio, el porcentaje contractual, las condiciones de
--     liquidación, los umbrales de retirada y el estado del contrato: datos comerciales que NO deben estar en claro ni en el
--     repositorio. La escribe y la lee SOLO el plano de control; el Core nunca la lee directamente (pide el enlace por un canal
--     firmado y solo cuando una empresa llega al paso de registro).
--   La traza de cambios reutiliza telephony_audit (0022) y registra solo los NOMBRES de los campos cambiados, nunca sus valores.
-- Solo crea una tabla nueva y vacía. Repetible (IF NOT EXISTS). Sin claves foráneas.
-- Reversión: 0023_zadarma_partner_program.down.sql (NO ejecutar sin exportar antes: se perdería la configuración).

CREATE TABLE IF NOT EXISTS telephony_partner_program (
  provider   VARCHAR(16)  NOT NULL,
  cipher     MEDIUMTEXT   NOT NULL,
  key_id     VARCHAR(32)  NOT NULL,
  updated_at BIGINT       NOT NULL,
  updated_by VARCHAR(120) NOT NULL,
  PRIMARY KEY (provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- El marcador de versión (registry_meta) lo fija el aplicador tras verificar las tablas: sin UPDATE aquí.
