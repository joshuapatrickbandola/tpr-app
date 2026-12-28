-- One row per signed-in browser. Only a hash of the cookie is stored.
-- "sessions" already means tutoring Saturdays, so these are logins.
CREATE TABLE logins (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX logins_by_user ON logins (user_id);

-- Wrong version codes, kept for a day to limit guessing.
CREATE TABLE join_tries (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  address text,
  tried_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX join_tries_by_time ON join_tries (tried_at);
