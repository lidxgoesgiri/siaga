-- Who acted, as the sign-in in front of the server named them (server/src/person.rs); null without one.
ALTER TABLE actions ADD COLUMN person text;
