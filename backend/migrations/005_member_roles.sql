ALTER TABLE members ADD COLUMN role_tags text;
INSERT INTO schema_version VALUES(5);
