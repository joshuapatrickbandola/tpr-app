-- Reports that arrived after their tutee was given to another tutor.
-- They aren't the tutee's report until ERDA accepts them, so nothing else counts them.
CREATE TABLE held_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id int NOT NULL REFERENCES versions,
  session_id int NOT NULL REFERENCES sessions,
  tutee_id uuid NOT NULL REFERENCES tutees,
  subject subject NOT NULL,
  tutor_id uuid NOT NULL REFERENCES users,           -- who wrote it
  answers jsonb NOT NULL,
  opened_at timestamptz, submitted_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  clock_offset_ms int NOT NULL DEFAULT 0,
  time_flagged boolean NOT NULL DEFAULT false,
  decided_by uuid REFERENCES users, decided_at timestamptz, accepted boolean,
  UNIQUE (session_id, tutee_id, subject, tutor_id),
  CHECK ((decided_at IS NULL) = (accepted IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL))
);
CREATE INDEX held_reports_waiting ON held_reports (version_id) WHERE decided_at IS NULL;
