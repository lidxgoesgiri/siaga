-- A message's raw text is no longer stored. The gate and the clustering embed the masked text, the
-- same text the evaluation trained and calibrated on (eval/PREREGISTRATION.md, "Text"), so a phone
-- number in a message never reaches the database. The dedup hash is still taken over the text as
-- received (server/src/ingest.rs), so duplicates are found as before.

ALTER TABLE messages DROP COLUMN text;
ALTER TABLE messages ADD CONSTRAINT messages_text_masked_size CHECK (octet_length(text_masked) <= 4096);

COMMENT ON COLUMN messages.text_masked IS
    'The message with phone numbers replaced by [phone]: what is embedded, shown and searched.';
