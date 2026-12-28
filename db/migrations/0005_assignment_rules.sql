-- Two rules that must hold even when two people assign at the same moment:
-- a tutor sits with one group per slot, and an assignment locks once its report is in.
CREATE FUNCTION check_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.tutor_id, NEW.group_id) IS DISTINCT FROM (OLD.tutor_id, OLD.group_id) AND EXISTS (
    SELECT FROM reports r WHERE (r.session_id, r.tutee_id, r.subject) = (OLD.session_id, OLD.tutee_id, OLD.subject)
  ) THEN
    RAISE EXCEPTION 'The report is already in' USING ERRCODE = 'TPR02';
  END IF;

  -- One at a time per tutor and session. The check below then sees what the one before it saved.
  PERFORM pg_advisory_xact_lock(NEW.session_id, hashtext(NEW.tutor_id::text));
  IF EXISTS (
    SELECT FROM assignments a
    JOIN groups g ON g.id = a.group_id
    JOIN groups n ON n.id = NEW.group_id
    WHERE a.session_id = NEW.session_id AND a.tutor_id = NEW.tutor_id AND g.id <> n.id
      AND (g.grade, g.slot) = (n.grade, n.slot) AND (a.tutee_id, a.subject) <> (NEW.tutee_id, NEW.subject)
  ) THEN
    RAISE EXCEPTION 'This tutor is with another group in that slot' USING ERRCODE = 'TPR01';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER check_assignment BEFORE INSERT OR UPDATE OF session_id, group_id, tutor_id ON assignments
  FOR EACH ROW EXECUTE FUNCTION check_assignment();
