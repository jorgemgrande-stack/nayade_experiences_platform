-- Solo se retira la columna nueva. `outcome` NO se reduce de nuevo a VARCHAR(16): podría truncar o fallar con filas
-- «skipped_knowledge» ya escritas; ensancharla es inocuo.
ALTER TABLE whatsapp_ai_log DROP COLUMN reason;
