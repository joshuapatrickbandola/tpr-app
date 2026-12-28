-- Marks choices that must be turned off when a family doesn't allow assignments.
-- A column, so the rule survives if ERDA rewords the choice.
ALTER TABLE form_options ADD COLUMN needs_assignments boolean NOT NULL DEFAULT false;
UPDATE form_options SET needs_assignments = true WHERE question = 'intervention' AND label = 'Take-home practice';
