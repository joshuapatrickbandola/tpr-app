/**
 * SQL for where a tutee was on the day of an assignment (alias `a`): their newest placement, leaving out
 * moves from that session's own report and later ones, and assessments recorded after that day. So a late report is still about the lesson of its day.
 * `version` is the parameter that holds the version's ID, such as "$3".
 */
export const placementThatDay = (version: string) => `
  SELECT p.id, p.tier, p.lesson, p.awaiting_assessment, p.refresher_module_id, p.report_id FROM placements p
  WHERE p.version_id = ${version} AND p.tutee_id = a.tutee_id AND p.subject = a.subject
    AND NOT EXISTS (
      SELECT FROM placements q JOIN reports qr ON qr.id = q.report_id JOIN sessions qs ON qs.id = qr.session_id
      WHERE q.version_id = p.version_id AND q.tutee_id = p.tutee_id AND q.subject = p.subject AND q.id <= p.id
        AND qs.held_on >= (SELECT held_on FROM sessions WHERE id = a.session_id))
    AND (p.assessment_id IS NULL
         OR (p.created_at AT TIME ZONE 'Asia/Manila')::date <= (SELECT held_on FROM sessions WHERE id = a.session_id))
  ORDER BY p.id DESC LIMIT 1`;

/**
 * SQL that moves a tutee when their report is saved. It goes in the same statement, after a step named `saved`
 * that returns the report's id, session_id, tutee_id, subject, tier, lesson, module_id and ready.
 *
 * Each report owns at most one placement. Editing the answer changes that one, so nobody moves twice.
 * Nothing changes when a newer session's report is in, or when the tutee has left the lesson the report is about.
 */
export const moveUp = (version: string) => `
  target AS (
    SELECT s.*, now_at.id AS now_id, own.id AS own_id,
           (now_at.tier, now_at.lesson) = (s.tier, s.lesson) AND NOT now_at.awaiting_assessment AS still_there,
           CASE WHEN s.ready <> 'no' AND s.lesson < 6 THEN s.lesson + 1 ELSE s.lesson END AS new_lesson,
           s.ready <> 'no' AND s.lesson = 6 AS waits,
           CASE WHEN s.ready = 'review' THEN s.module_id END AS refresher
    FROM saved s
    JOIN LATERAL (
      SELECT id, tier, lesson, awaiting_assessment FROM placements
      WHERE version_id = ${version} AND tutee_id = s.tutee_id AND subject = s.subject ORDER BY id DESC LIMIT 1
    ) now_at ON true
    LEFT JOIN placements own ON own.report_id = s.id
    WHERE NOT EXISTS (
      SELECT FROM reports later JOIN sessions ls ON ls.id = later.session_id JOIN rounds lr ON lr.id = ls.round_id
      WHERE lr.version_id = ${version} AND later.tutee_id = s.tutee_id AND later.subject = s.subject
        AND ls.held_on > (SELECT held_on FROM sessions WHERE id = s.session_id))
  ), corrected AS (
    UPDATE placements p SET lesson = t.new_lesson, awaiting_assessment = t.waits, refresher_module_id = t.refresher
    FROM target t WHERE p.id = t.own_id AND t.own_id = t.now_id
  ), moved AS (
    INSERT INTO placements (version_id, tutee_id, subject, tier, lesson, awaiting_assessment, refresher_module_id, report_id)
    SELECT ${version}, tutee_id, subject, tier, new_lesson, waits, refresher, id
    FROM target WHERE own_id IS NULL AND ready <> 'no' AND still_there
  )`;
