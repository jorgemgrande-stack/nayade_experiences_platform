-- Elephant Reception AI: perfil de la recepcionista de cada empresa (identidad ampliada, voz, comportamiento, mensajes y
-- reglas de atención). Complementa a reception_settings (que conserva nombre, idioma, tono, saludo, horarios, derivación y
-- reglas) sin tocarla. Fila única por empresa. Aditiva (solo CREATE TABLE); sin datos iniciales: sin fila se aplican los
-- valores genéricos del código. El conocimiento empresarial NO vive aquí (es de Elephant Knowledge).
CREATE TABLE IF NOT EXISTS reception_profile (
  id                   TINYINT UNSIGNED NOT NULL,
  voice_id             VARCHAR(80)      NULL,
  personality          VARCHAR(16)      NOT NULL DEFAULT 'profesional',
  personality_custom   VARCHAR(400)     NULL,
  formality            VARCHAR(8)       NOT NULL DEFAULT 'usted',
  brevity              VARCHAR(10)      NOT NULL DEFAULT 'breve',
  display_company      VARCHAR(120)     NULL,
  spoken_company       VARCHAR(120)     NULL,
  extra_languages      VARCHAR(60)      NULL,
  farewell             VARCHAR(300)     NULL,
  after_hours_greeting VARCHAR(400)     NULL,
  transfer_message     VARCHAR(300)     NULL,
  fallback_message     VARCHAR(300)     NULL,
  data_to_collect      VARCHAR(600)     NULL,
  data_to_share        VARCHAR(600)     NULL,
  call_reasons         VARCHAR(800)     NULL,
  departments          VARCHAR(800)     NULL,
  escalation_rules     VARCHAR(800)     NULL,
  forbidden_info       VARCHAR(800)     NULL,
  pronunciations       VARCHAR(600)     NULL,
  clarification_rules  VARCHAR(500)     NULL,
  updated_by           INT              NULL,
  updated_at           TIMESTAMP(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT chk_reception_profile_singleton CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
