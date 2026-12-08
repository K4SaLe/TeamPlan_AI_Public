CREATE TABLE chat_summaries(project_id integer PRIMARY KEY REFERENCES projects, summary_json text NOT NULL, up_to_id integer NOT NULL, message_count integer NOT NULL, created_by integer NOT NULL REFERENCES users, created_at timestamptz NOT NULL);
INSERT INTO schema_version VALUES(6);
