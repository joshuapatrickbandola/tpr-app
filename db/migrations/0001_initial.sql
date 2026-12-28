-- The first tables, from handoff section 6.
-- Once this has run on a real database, don't edit it. Add a new migration instead.

CREATE TYPE division   AS ENUM ('ERDA','DEE','DLR');
CREATE TYPE staff_kind AS ENUM ('deputy','pool');
CREATE TYPE subject    AS ENUM ('math','english');
CREATE TYPE tier       AS ENUM ('foundational','basic','intermediate','advanced');
CREATE TYPE presence   AS ENUM ('present','absent');
CREATE TYPE readiness  AS ENUM ('yes','review','no');
CREATE TYPE version_status AS ENUM ('draft','open','closed');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  google_sub text UNIQUE,
  full_name text NOT NULL,
  facebook_url text, contact_number text,
  emergency_name text, emergency_contact text,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE versions (                              -- one per term
  id serial PRIMARY KEY, name text NOT NULL UNIQUE,
  starts_on date NOT NULL, ends_on date NOT NULL CHECK (ends_on > starts_on),
  status version_status NOT NULL DEFAULT 'draft',
  copied_from int REFERENCES versions,
  join_code text UNIQUE CHECK (join_code ~ '^[2-9A-HJKMNP-Z]{8}$'),
  code_active boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES users, closed_at timestamptz,
  CHECK (NOT code_active OR (status = 'open' AND join_code IS NOT NULL))
);

CREATE TABLE version_members (                       -- the approved list, and the roles
  version_id int REFERENCES versions, user_id uuid REFERENCES users,
  division division, staff_kind staff_kind,          -- both null for a tutor
  joined_at timestamptz,                             -- null until they first enter
  removed_at timestamptz,
  PRIMARY KEY (version_id, user_id),
  CHECK ((division IS NULL) = (staff_kind IS NULL))
);

CREATE TABLE join_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id int NOT NULL REFERENCES versions, user_id uuid NOT NULL REFERENCES users,
  asked_role text NOT NULL CHECK (asked_role IN ('tutor','pool','deputy')),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','approved','declined')),
  decided_by uuid REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_waiting_request ON join_requests (version_id, user_id) WHERE status = 'waiting';

CREATE TABLE tutees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name text NOT NULL, last_name text NOT NULL,
  birth_date date,                                   -- show age, never store it
  assignments_allowed boolean NOT NULL DEFAULT true,
  health_note text,
  photo_key text, photo_consent boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  CHECK (photo_key IS NULL OR photo_consent)
);

CREATE TABLE enrollments (                           -- a tutee's place in one version
  version_id int REFERENCES versions, tutee_id uuid REFERENCES tutees,
  grade smallint NOT NULL CHECK (grade IN (5,6)),
  left_at timestamptz,
  PRIMARY KEY (version_id, tutee_id)
);

CREATE TABLE tutee_private (                         -- separate so it is hard to leak
  tutee_id uuid PRIMARY KEY REFERENCES tutees ON DELETE CASCADE,
  parent_name text, parent_contact text, address text, preferred_hospital text
);

CREATE TABLE rounds (
  id serial PRIMARY KEY, version_id int NOT NULL REFERENCES versions,
  name text NOT NULL, starts_on date NOT NULL, ends_on date,
  UNIQUE (version_id, name)
);

CREATE TABLE sessions (
  id serial PRIMARY KEY,
  round_id int NOT NULL REFERENCES rounds,
  number int NOT NULL, held_on date NOT NULL,
  due_at timestamptz NOT NULL, extended_until timestamptz NOT NULL,
  created_by uuid NOT NULL REFERENCES users,
  UNIQUE (round_id, number), UNIQUE (round_id, held_on), CHECK (extended_until >= due_at)
);

CREATE TABLE groups (
  id serial PRIMARY KEY,
  round_id int NOT NULL REFERENCES rounds,
  grade smallint NOT NULL CHECK (grade IN (5,6)),
  subject subject NOT NULL,
  number smallint NOT NULL CHECK (number BETWEEN 1 AND 6),
  cohort char(1) GENERATED ALWAYS AS (CASE WHEN number <= 3 THEN 'A' ELSE 'B' END) STORED,
  slot smallint GENERATED ALWAYS AS
    (CASE WHEN (subject = 'math') = (number <= 3) THEN 1 ELSE 2 END) STORED,
  UNIQUE (round_id, grade, subject, number), UNIQUE (id, subject, round_id)
);

CREATE TABLE group_members (
  id serial PRIMARY KEY,
  tutee_id uuid NOT NULL REFERENCES tutees,
  group_id int NOT NULL, subject subject NOT NULL, round_id int NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(), left_at timestamptz,
  FOREIGN KEY (group_id, subject, round_id) REFERENCES groups (id, subject, round_id)
);
CREATE UNIQUE INDEX one_active_group ON group_members (tutee_id, subject, round_id) WHERE left_at IS NULL;
-- same cohort and matching grade: check in the API transaction or a trigger

CREATE TABLE modules (
  id serial PRIMARY KEY, version_id int NOT NULL REFERENCES versions,
  subject subject NOT NULL, number smallint NOT NULL,
  title text NOT NULL, objectives text[] NOT NULL DEFAULT '{}',
  UNIQUE (version_id, subject, number), UNIQUE (id, version_id)
);

CREATE TABLE path_lessons (
  version_id int NOT NULL REFERENCES versions,
  subject subject NOT NULL, tier tier NOT NULL, grade smallint NOT NULL,
  lesson smallint NOT NULL CHECK (lesson BETWEEN 1 AND 6),
  module_id int NOT NULL, continued boolean NOT NULL DEFAULT false,
  FOREIGN KEY (module_id, version_id) REFERENCES modules (id, version_id),
  PRIMARY KEY (version_id, subject, tier, grade, lesson),
  CHECK (NOT (subject = 'math' AND tier = 'advanced'))
);

CREATE TABLE module_files (
  id serial PRIMARY KEY, module_id int NOT NULL REFERENCES modules,
  kind text NOT NULL CHECK (kind IN ('tutor_copy','student_copy','play_activity')),
  file_key text NOT NULL, version int NOT NULL DEFAULT 1,
  uploaded_by uuid REFERENCES users, uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (module_id, kind, version)
);

CREATE TABLE tutee_attendance (
  session_id int REFERENCES sessions, tutee_id uuid REFERENCES tutees,
  status presence NOT NULL, marked_by uuid NOT NULL REFERENCES users,
  conflict_status presence, conflict_by uuid REFERENCES users,
  version int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, tutee_id)
);

CREATE TABLE tutor_attendance (
  session_id int REFERENCES sessions, tutor_id uuid REFERENCES users,
  grade smallint NOT NULL CHECK (grade IN (5,6)),    -- 5 morning, 6 afternoon
  status presence NOT NULL, marked_by uuid NOT NULL REFERENCES users,
  version int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, tutor_id, grade)
);

CREATE TABLE assignments (
  session_id int REFERENCES sessions, tutee_id uuid REFERENCES tutees,
  subject subject NOT NULL,
  group_id int NOT NULL REFERENCES groups,           -- the group on that day
  tutor_id uuid NOT NULL REFERENCES users,
  assigned_by uuid NOT NULL REFERENCES users, version int NOT NULL DEFAULT 1,
  PRIMARY KEY (session_id, tutee_id, subject)
);
CREATE INDEX assignments_by_tutor ON assignments (tutor_id, session_id);

CREATE TABLE reports (
  id uuid PRIMARY KEY,                               -- made on the phone
  session_id int NOT NULL, tutee_id uuid NOT NULL, subject subject NOT NULL,
  tutor_id uuid NOT NULL REFERENCES users,
  module_id int NOT NULL REFERENCES modules,
  tier tier NOT NULL, lesson smallint NOT NULL,      -- as they were that day
  finished smallint NOT NULL CHECK (finished BETWEEN 0 AND 3),
  worksheet smallint CHECK (worksheet BETWEEN 0 AND 3),
  understanding smallint NOT NULL CHECK (understanding BETWEEN 0 AND 3),
  participation smallint NOT NULL CHECK (participation BETWEEN 0 AND 2),
  last_plan_helped smallint CHECK (last_plan_helped BETWEEN 0 AND 2),
  ready readiness NOT NULL, notes text NOT NULL DEFAULT '',
  opened_at timestamptz, submitted_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  clock_offset_ms int NOT NULL DEFAULT 0,
  time_flagged boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
  UNIQUE (session_id, tutee_id, subject),
  FOREIGN KEY (session_id, tutee_id, subject) REFERENCES assignments,
  CHECK (NOT (subject = 'math' AND tier = 'advanced'))
);
CREATE INDEX reports_by_tutee ON reports (tutee_id, subject, session_id DESC);
CREATE INDEX reports_by_module ON reports (module_id, session_id);

CREATE TABLE form_options (
  id serial PRIMARY KEY, version_id int NOT NULL REFERENCES versions,
  question text NOT NULL CHECK (question IN
    ('activity','difficulty','helped','mood','intervention','follow_up')),
  subject subject,                                   -- null means both
  label text NOT NULL, sort smallint NOT NULL, exclusive boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE report_options (
  report_id uuid REFERENCES reports ON DELETE CASCADE,
  option_id int REFERENCES form_options,
  PRIMARY KEY (report_id, option_id)
);

CREATE TABLE assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), version_id int NOT NULL REFERENCES versions,
  tutee_id uuid NOT NULL REFERENCES tutees, subject subject NOT NULL,
  from_tier tier, to_tier tier NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users, recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (subject = 'math' AND to_tier = 'advanced'))
);

CREATE TABLE placements (                            -- history; the newest row is current
  id bigserial PRIMARY KEY, version_id int NOT NULL REFERENCES versions,
  tutee_id uuid NOT NULL REFERENCES tutees, subject subject NOT NULL,
  tier tier NOT NULL, lesson smallint NOT NULL CHECK (lesson BETWEEN 1 AND 6),
  awaiting_assessment boolean NOT NULL DEFAULT false,
  refresher_module_id int REFERENCES modules,
  report_id uuid UNIQUE REFERENCES reports,          -- one move per report
  assessment_id uuid UNIQUE REFERENCES assessments,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (subject = 'math' AND tier = 'advanced'))
);
CREATE INDEX current_placement ON placements (version_id, tutee_id, subject, id DESC);

CREATE TABLE module_feedback (
  id uuid PRIMARY KEY, tutor_id uuid NOT NULL REFERENCES users,
  module_id int NOT NULL REFERENCES modules, round_id int NOT NULL REFERENCES rounds,
  unclear text NOT NULL DEFAULT '', improve text NOT NULL DEFAULT '',
  worked text NOT NULL DEFAULT '', version int NOT NULL DEFAULT 1,
  UNIQUE (tutor_id, module_id, round_id), CHECK (unclear || improve || worked <> '')
);

CREATE TABLE comments (
  id uuid PRIMARY KEY, version_id int NOT NULL REFERENCES versions,
  author_id uuid NOT NULL REFERENCES users,
  about text NOT NULL CHECK (about IN ('tutee','tutor','module','session','app')),
  tutee_id uuid REFERENCES tutees, tutor_id uuid REFERENCES users,
  module_id int REFERENCES modules, session_id int REFERENCES sessions,
  body text NOT NULL, resolved_by uuid REFERENCES users, resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mutations (                             -- stops a retry from saving twice
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users,
  kind text NOT NULL, result jsonb NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY, version_id int REFERENCES versions, user_id uuid REFERENCES users,
  action text NOT NULL, entity text NOT NULL, entity_id text,
  happened_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now()
);
