-- The first word of distress in a message's text, or null. It is written with the decision: the
-- word alone puts the message in the queue, whatever the gate decided.
ALTER TABLE decisions ADD COLUMN distress_word text;
