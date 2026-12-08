ALTER TABLE task_submissions ADD COLUMN note text;
INSERT INTO schema_version VALUES(8);
