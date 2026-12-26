-- Where the messages of a run of own messages come from (ISO 3166-1 alpha-2), or null. The towns in
-- its messages are looked up there; those of a replayed event in the event's own area.
ALTER TABLE runs ADD COLUMN country text;
