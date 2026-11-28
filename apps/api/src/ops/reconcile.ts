import type { Q } from '../db/pool.js';

/**
 * Read-only data-integrity audit used for incident investigation and recovery (Assessment 15).
 * Each check returns the offending rows so an operator can inspect, then apply the documented remediation.
 * Nothing here mutates data; fixes are explicit, audited actions (regrade, revoke, requeue).
 */
export interface Finding { check: string; severity: 'high' | 'medium'; description: string; remediation: string; rows: Record<string, unknown>[] }

export async function reconcile(q: Q): Promise<Finding[]> {
  const out: Finding[] = [];
  const add = async (check: string, severity: Finding['severity'], description: string, remediation: string, sql: string) => {
    const rows = (await q.query(sql)).rows;
    if (rows.length) out.push({ check, severity, description, remediation, rows });
  };

  // Incident 1: incorrect grades ------------------------------------------------------------------------------------------
  await add('graded_attempt_score_mismatch', 'high',
    'Graded attempts whose stored score disagrees with the sum of per-question points or with the percentage formula.',
    'POST /v1/attempts/{id}/regrade (assessor/instructor) re-runs deterministic grading; the original is kept in the audit log.',
    `SELECT at.id AS attempt_id, at.points, at.max_points, at.score_pct, s.sum_points, s.sum_max
       FROM attempts at JOIN LATERAL (SELECT COALESCE(sum(aa.points_awarded),0) AS sum_points, COALESCE(sum(q.points),0) AS sum_max
                                        FROM attempt_answers aa JOIN assessment_questions q ON q.id=aa.question_id WHERE aa.attempt_id=at.id) s ON true
      WHERE at.status='graded' AND (at.points <> s.sum_points OR at.max_points <> s.sum_max OR at.score_pct <> round(CASE WHEN s.sum_max=0 THEN 0 ELSE s.sum_points*100/s.sum_max END, 2))`);
  await add('grade_pct_mismatch', 'high', 'Assignment grades whose percentage/pass flag disagrees with points or with the sum of rubric scores.',
    'Re-grade via POST /v1/submissions/{id}/grade with a reason (history is preserved).',
    `SELECT g.id AS grade_id, g.submission_id, g.points, g.score_pct, g.passed, a.passing_pct, rs.sum_points
       FROM grades g JOIN submissions s ON s.id=g.submission_id JOIN assignments a ON a.id=s.assignment_id
       JOIN LATERAL (SELECT COALESCE(sum(points),0) AS sum_points FROM rubric_scores WHERE grade_id=g.id) rs ON true
      WHERE g.points <> rs.sum_points OR g.score_pct <> round(g.points*100/g.max_points, 2) OR g.passed <> (g.score_pct >= a.passing_pct)`);

  // Incident 2: duplicated attempts ------------------------------------------------------------------------------------------
  await add('attempts_over_limit', 'high', 'Learners with more attempts than the assessment allows.',
    'Investigate request logs (request_id in audit_logs); remove/void the surplus attempt through a reviewed migration.',
    `SELECT at.assessment_id, at.user_id, count(*)::int AS attempts, a.max_attempts FROM attempts at JOIN assessments a ON a.id=at.assessment_id
      GROUP BY at.assessment_id, at.user_id, a.max_attempts HAVING count(*) > a.max_attempts`);
  await add('multiple_open_attempts', 'high', 'More than one in-progress attempt for the same learner and assessment.',
    'Close the extra attempt; the partial unique index attempts_one_open_uq must exist (check migration state).',
    `SELECT assessment_id, user_id, count(*)::int AS open_attempts FROM attempts WHERE status='in_progress' GROUP BY assessment_id, user_id HAVING count(*) > 1`);
  await add('attempts_stuck_ungraded', 'medium', 'Submitted attempts not graded after 5 minutes (grading dependency outage or dead job).',
    'Check /admin/jobs; fix the Python service, then POST /v1/admin/jobs/{id}/retry for dead jobs.',
    `SELECT id AS attempt_id, status, submitted_at FROM attempts WHERE status IN ('submitted','regrade_pending') AND submitted_at < now() - interval '5 minutes'`);

  // Incident 3: progress desynchronisation ---------------------------------------------------------------------------------------
  await add('completed_lesson_with_incomplete_prerequisite', 'high', 'Lessons marked completed while an explicit prerequisite lesson is not completed.',
    'Review audit trail for lesson.complete; reset the offending lesson_progress row after confirming no legitimate path (e.g. prerequisites added after completion).',
    `SELECT p.enrollment_id, p.lesson_id, lp.prerequisite_lesson_id FROM lesson_progress p JOIN lesson_prerequisites lp ON lp.lesson_id=p.lesson_id
      WHERE p.status='completed' AND NOT EXISTS (SELECT 1 FROM lesson_progress x WHERE x.enrollment_id=p.enrollment_id AND x.lesson_id=lp.prerequisite_lesson_id AND x.status='completed')`);
  await add('progress_for_foreign_lesson', 'high', 'Progress rows pointing at a lesson outside the enrolled course.',
    'Delete the row after confirming it was created by a defect; progress is derived data and safe to rebuild from lesson.complete audit events.',
    `SELECT p.id, p.enrollment_id, p.lesson_id FROM lesson_progress p JOIN enrollments e ON e.id=p.enrollment_id JOIN lessons l ON l.id=p.lesson_id WHERE l.course_id <> e.course_id`);
  await add('enrollment_completed_without_certificate', 'medium', 'Enrollments marked completed that have no certificate (or certificate without completed enrollment).',
    'Re-run POST /courses/{id}/certificate as the learner (idempotent) or set enrollment back to active.',
    `SELECT e.id AS enrollment_id, e.user_id, e.course_id FROM enrollments e WHERE e.status='completed' AND NOT EXISTS (SELECT 1 FROM certificates c WHERE c.enrollment_id=e.id)`);

  // Incident 4: broken video access -----------------------------------------------------------------------------------------------
  await add('video_not_ready', 'medium', 'Videos referenced by lessons that are not in the ready state.',
    'Check the process_video job (/admin/jobs); requeue if dead. Learners see "processing" until ready.',
    `SELECT v.id AS video_id, v.status, l.id AS lesson_id FROM videos v JOIN lessons l ON l.video_id=v.id WHERE v.status <> 'ready'`);

  // Incident 5: incorrect certificate issuance ----------------------------------------------------------------------------------------
  await add('certificate_without_eligibility', 'high', 'Active certificates whose holder currently fails a requirement (incomplete lessons, unpassed required assessment/assignment).',
    'Review the audit trail (certificate.issue, grade.revise); revoke with POST /v1/certificates/{id}/revoke if issuance was wrong.',
    `SELECT ce.id AS certificate_id, ce.serial, ce.user_id, ce.course_id,
            (SELECT count(*) FROM lessons l WHERE l.course_id=ce.course_id AND NOT EXISTS (SELECT 1 FROM lesson_progress p WHERE p.enrollment_id=ce.enrollment_id AND p.lesson_id=l.id AND p.status='completed'))::int AS lessons_missing,
            (SELECT count(*) FROM assessments a WHERE a.course_id=ce.course_id AND a.required AND a.published_version IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attempts x WHERE x.assessment_id=a.id AND x.user_id=ce.user_id AND x.status='graded' AND x.passed))::int AS assessments_unpassed,
            (SELECT count(*) FROM assignments a WHERE a.course_id=ce.course_id AND a.required AND NOT EXISTS (SELECT 1 FROM submissions s JOIN grades g ON g.submission_id=s.id WHERE s.assignment_id=a.id AND s.user_id=ce.user_id AND g.passed))::int AS assignments_unpassed
       FROM certificates ce WHERE ce.revoked_at IS NULL
        AND ( EXISTS (SELECT 1 FROM lessons l WHERE l.course_id=ce.course_id AND NOT EXISTS (SELECT 1 FROM lesson_progress p WHERE p.enrollment_id=ce.enrollment_id AND p.lesson_id=l.id AND p.status='completed'))
           OR EXISTS (SELECT 1 FROM assessments a WHERE a.course_id=ce.course_id AND a.required AND a.published_version IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attempts x WHERE x.assessment_id=a.id AND x.user_id=ce.user_id AND x.status='graded' AND x.passed))
           OR EXISTS (SELECT 1 FROM assignments a WHERE a.course_id=ce.course_id AND a.required AND NOT EXISTS (SELECT 1 FROM submissions s JOIN grades g ON g.submission_id=s.id WHERE s.assignment_id=a.id AND s.user_id=ce.user_id AND g.passed)) )`);
  return out;
}
