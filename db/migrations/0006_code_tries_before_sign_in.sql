-- A scanned link shows the version's name before anyone signs in, so a wrong code there has no person to count against.
-- The address still counts.
ALTER TABLE join_tries ALTER COLUMN user_id DROP NOT NULL;
