ALTER TABLE tasks ADD COLUMN start_date date;
INSERT INTO schema_version VALUES(4);
