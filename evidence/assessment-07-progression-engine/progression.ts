import type { Q } from '../db/pool.js';

/** Pure unlock evaluation (Assessment 07). Server is the only authority; the UI only renders this result. */
export type LockReason = 'PREVIOUS_LESSON_INCOMPLETE' | 'PREREQUISITE_INCOMPLETE' | 'PREVIOUS_TOPIC_ASSESSMENT_NOT_PASSED';
export type LessonState = 'completed' | 'unlocked' | 'locked';

export interface LessonNode { id: string; topicId: string; topicIndex: number }
export interface EvalInput {
  lessons: LessonNode[];                    // ordered: topic position, lesson position
  completed: Set<string>;
  prereqs: Map<string, string[]>;           // lessonId -> prerequisite lesson ids
  sequential: boolean;
  topicGatePassed: Map<number, boolean>;    // topicIndex -> required assessments of previous topic passed?
}
export interface EvalResult { id: string; state: LessonState; reasons: LockReason[] }

export function evaluateUnlocks(inp: EvalInput): Map<string, EvalResult> {
  const out = new Map<string, EvalResult>();
  inp.lessons.forEach((l, i) => {
    if (inp.completed.has(l.id)) { out.set(l.id, { id: l.id, state: 'completed', reasons: [] }); return; }
    const reasons: LockReason[] = [];
    if (inp.sequential) {
      const prev = inp.lessons[i - 1];
      if (prev && !inp.completed.has(prev.id)) reasons.push('PREVIOUS_LESSON_INCOMPLETE');
      if (l.topicIndex > 0 && inp.topicGatePassed.get(l.topicIndex) === false) reasons.push('PREVIOUS_TOPIC_ASSESSMENT_NOT_PASSED');
    }
    const pre = inp.prereqs.get(l.id) ?? [];
    if (pre.some((p) => !inp.completed.has(p))) reasons.push('PREREQUISITE_INCOMPLETE');
    out.set(l.id, { id: l.id, state: reasons.length ? 'locked' : 'unlocked', reasons });
  });
  return out;
}

export interface CourseOutline {
  topics: { id: string; title: string; position: number; lessons: {
    id: string; title: string; position: number; contentType: string; durationMin: number; state: LessonState; reasons: LockReason[];
  }[] }[];
  totalLessons: number; completedLessons: number; progressPct: number;
}

/** Loads state for one learner and evaluates the full outline in a constant number of queries (no N+1). */
export async function loadOutline(q: Q, enrollmentId: string, courseId: string, sequential: boolean): Promise<CourseOutline> {
  // Sequential on purpose: `q` may be a single transaction client, which must not run concurrent queries.
  const lessonsR = await q.query(`SELECT l.id, l.title, l.position, l.content_type, l.duration_min, t.id AS topic_id, t.title AS topic_title, t.position AS topic_pos
               FROM lessons l JOIN topics t ON t.id = l.topic_id WHERE l.course_id=$1 ORDER BY t.position, t.id, l.position, l.id`, [courseId]);
  const doneR = await q.query(`SELECT lesson_id FROM lesson_progress WHERE enrollment_id=$1 AND status='completed'`, [enrollmentId]);
  const preR = await q.query(`SELECT lp.lesson_id, lp.prerequisite_lesson_id FROM lesson_prerequisites lp JOIN lessons l ON l.id=lp.lesson_id WHERE l.course_id=$1`, [courseId]);
  const gateR = await q.query(`SELECT a.topic_id, bool_and(EXISTS (SELECT 1 FROM attempts at WHERE at.assessment_id=a.id AND at.user_id=e.user_id AND at.status='graded' AND at.passed)) AS passed
               FROM assessments a JOIN enrollments e ON e.id=$1
              WHERE a.course_id=$2 AND a.required AND a.published_version IS NOT NULL AND a.topic_id IS NOT NULL GROUP BY a.topic_id`, [enrollmentId, courseId]);
  const topicOrder: string[] = [];
  for (const r of lessonsR.rows) if (!topicOrder.includes(r.topic_id)) topicOrder.push(r.topic_id);
  const lessons: LessonNode[] = lessonsR.rows.map((r) => ({ id: r.id, topicId: r.topic_id, topicIndex: topicOrder.indexOf(r.topic_id) }));
  const gatePassedByTopic = new Map<string, boolean>(gateR.rows.map((r) => [r.topic_id, r.passed]));
  const topicGatePassed = new Map<number, boolean>();
  topicOrder.forEach((_, idx) => { if (idx > 0) topicGatePassed.set(idx, gatePassedByTopic.get(topicOrder[idx - 1]) ?? true); });
  const prereqs = new Map<string, string[]>();
  for (const r of preR.rows) prereqs.set(r.lesson_id, [...(prereqs.get(r.lesson_id) ?? []), r.prerequisite_lesson_id]);
  const completed = new Set<string>(doneR.rows.map((r) => r.lesson_id));
  const ev = evaluateUnlocks({ lessons, completed, prereqs, sequential, topicGatePassed });

  const topics: CourseOutline['topics'] = [];
  for (const r of lessonsR.rows) {
    let t = topics.find((x) => x.id === r.topic_id);
    if (!t) { t = { id: r.topic_id, title: r.topic_title, position: r.topic_pos, lessons: [] }; topics.push(t); }
    const e = ev.get(r.id)!;
    t.lessons.push({ id: r.id, title: r.title, position: r.position, contentType: r.content_type, durationMin: r.duration_min, state: e.state, reasons: e.reasons });
  }
  const total = lessons.length, done = completed.size;
  return { topics, totalLessons: total, completedLessons: done, progressPct: total ? Math.floor((done * 100) / total) : 0 };
}

export function findLesson(outline: CourseOutline, lessonId: string) {
  for (const t of outline.topics) for (const l of t.lessons) if (l.id === lessonId) return l;
  return undefined;
}
