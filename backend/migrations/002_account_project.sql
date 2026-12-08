ALTER TABLE users ADD COLUMN deleted_at timestamptz;
ALTER TABLE projects ADD COLUMN deleted_at timestamptz;
ALTER TABLE projects ADD COLUMN metadata_revision integer NOT NULL DEFAULT 1;
CREATE TABLE plan_requests (
    user_id integer NOT NULL REFERENCES users(id),
    request_id text NOT NULL,
    payload_hash text NOT NULL,
    project_id integer NOT NULL REFERENCES projects(id),
    PRIMARY KEY (user_id, request_id)
);
INSERT INTO schema_version VALUES (2);
