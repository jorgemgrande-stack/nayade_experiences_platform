-- allow-destructive
ALTER TABLE zadarma_calls DROP COLUMN answered_by;
ALTER TABLE zadarma_calls DROP COLUMN provider;
DROP TABLE IF EXISTS zadarma_call_notes;
DROP TABLE IF EXISTS zadarma_call_followups;
DROP TABLE IF EXISTS zadarma_call_attempts;
