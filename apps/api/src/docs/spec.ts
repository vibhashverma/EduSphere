import type { RouteInfo } from './routes.js';

/**
 * API documentation source of truth. Every Express route MUST have an entry here (enforced by tests/api-docs.test.ts),
 * so the OpenAPI spec and Postman collection cannot drift from the implementation.
 *
 * Row: [METHOD path, tag, access, summary, success status]
 * access: public | user (any signed-in) | comma-separated roles (+ resource-level checks described in summary/notes)
 */
type Row = [string, string, string, string, number];
const T = {
  ops: 'Operations', auth: 'Auth', course: 'Course hierarchy', enroll: 'Enrollment', progress: 'Progress & lessons', assess: 'Assessments & attempts',
  assign: 'Assignments & submissions', grade: 'Grading & feedback', cert: 'Certificates', media: 'Media, files & payments', admin: 'Administration', notify: 'Notifications & analytics',
};

export const ROWS: Row[] = [
  ['GET /health', T.ops, 'public', 'Liveness probe', 200],
  ['GET /ready', T.ops, 'public', 'Readiness probe (checks database connectivity)', 200],
  ['GET /openapi.json', T.ops, 'public', 'This OpenAPI 3 document', 200],
  ['GET /docs', T.ops, 'public', 'Swagger UI', 200],
  ['GET /metrics', T.ops, 'public', 'Prometheus-style counters (requests, 5xx, per-status)', 200],

  ['POST /v1/auth/register', T.auth, 'public', 'Create a learner account (privileged roles are admin-assigned only)', 201],
  ['POST /v1/auth/login', T.auth, 'public', 'Sign in; returns access token and sets httpOnly refresh cookie', 200],
  ['POST /v1/auth/refresh', T.auth, 'public', 'Rotate refresh token (reuse of a revoked token revokes the whole family)', 200],
  ['POST /v1/auth/logout', T.auth, 'public', 'Revoke the current refresh token', 200],
  ['GET /v1/auth/me', T.auth, 'user', 'Current user and roles', 200],

  ['GET /v1/courses', T.course, 'public', 'Catalog of published courses (pagination, search q, free filter)', 200],
  ['POST /v1/courses', T.course, 'instructor,author,admin', 'Create a draft course (caller becomes owner)', 201],
  ['GET /v1/courses/{id}', T.course, 'user', 'Course detail + outline; unpublished courses are 404 for non-staff', 200],
  ['PATCH /v1/courses/{id}', T.course, 'instructor,author,admin (course staff)', 'Update course settings (audited)', 200],
  ['GET /v1/manage/courses', T.course, 'instructor,author,assessor,admin', 'Courses the caller owns or is assigned to', 200],
  ['POST /v1/courses/{id}/submit-review', T.course, 'instructor,author,admin (course staff)', 'draft -> in_review', 200],
  ['POST /v1/courses/{id}/publish', T.course, 'instructor of the course, admin', 'Publish and snapshot a new course version', 200],
  ['POST /v1/courses/{id}/archive', T.course, 'instructor of the course, admin', 'Archive a course', 200],
  ['GET /v1/courses/{id}/history', T.course, 'course staff', 'Published versions + audited change history', 200],
  ['GET /v1/courses/{id}/version/{version}', T.course, 'course staff', 'Snapshot of a published version', 200],
  ['GET /v1/courses/{id}/staff', T.course, 'course staff', 'Staff assigned to the course', 200],
  ['PUT /v1/courses/{id}/staff', T.course, 'instructor of the course, admin', 'Replace staff assignments (user must hold the global role)', 200],
  ['POST /v1/courses/{id}/topics', T.course, 'course editors', 'Add a topic', 201],
  ['PATCH /v1/topics/{id}', T.course, 'course editors', 'Rename/reorder a topic', 200],
  ['DELETE /v1/topics/{id}', T.course, 'course editors', 'Delete a topic and its lessons', 200],
  ['POST /v1/topics/{id}/lessons', T.course, 'course editors', 'Add a lesson (text, video or file)', 201],
  ['PATCH /v1/lessons/{id}', T.course, 'course editors', 'Edit a lesson', 200],
  ['DELETE /v1/lessons/{id}', T.course, 'course editors', 'Delete a lesson', 200],
  ['GET /v1/lessons/{id}/prerequisites', T.course, 'course staff', 'List prerequisite lesson ids', 200],
  ['PUT /v1/lessons/{id}/prerequisites', T.course, 'course editors', 'Replace prerequisites (same course, no cycles)', 200],

  ['POST /v1/courses/{id}/enroll', T.enroll, 'user', 'Enroll in a free published course (paid courses return 402; idempotent)', 201],
  ['DELETE /v1/courses/{id}/enroll', T.enroll, 'user', 'Cancel own enrollment (blocked once a certificate exists)', 200],
  ['GET /v1/me/enrollments', T.enroll, 'user', 'My enrollments with progress', 200],

  ['GET /v1/courses/{id}/learn', T.progress, 'enrolled learner', 'Lesson-player outline with server-computed lock state', 200],
  ['GET /v1/lessons/{id}', T.progress, 'enrolled learner (unlocked lesson) or course staff', 'Lesson content; 403 LESSON_LOCKED with reasons when locked', 200],
  ['PUT /v1/lessons/{id}/position', T.progress, 'enrolled learner', 'Save playback position (unlocked lessons only)', 200],
  ['POST /v1/lessons/{id}/complete', T.progress, 'enrolled learner', 'Mark lesson complete (server evaluates unlock rules; idempotent)', 200],

  ['GET /v1/courses/{id}/assessments', T.assess, 'enrolled learner or course staff', 'List assessments with attempts used / versions', 200],
  ['POST /v1/courses/{id}/assessments', T.assess, 'course editors', 'Create an assessment with draft version 1', 201],
  ['GET /v1/assessments/{id}', T.assess, 'enrolled learner or course staff', 'Assessment metadata; staff also receive questions and the answer key', 200],
  ['PATCH /v1/assessments/{id}', T.assess, 'course editors', 'Update attempt limit, pass mark, time limit, deadline', 200],
  ['POST /v1/assessments/{id}/import-csv', T.assess, 'course editors', 'Preview a question-bank CSV import (validated by the Python utility; saves nothing)', 200],
  ['POST /v1/assessments/{id}/versions', T.assess, 'course editors', 'Create a new draft version (clone of latest)', 201],
  ['PUT /v1/assessment-versions/{id}/questions', T.assess, 'course editors', 'Replace questions of a DRAFT version (published versions are immutable)', 200],
  ['POST /v1/assessment-versions/{id}/publish', T.assess, 'course editors', 'Publish a draft version (becomes immutable)', 200],
  ['POST /v1/assessments/{id}/attempts', T.assess, 'enrolled learner', 'Start (or resume) an attempt; enforces eligibility, deadline, attempt limit', 201],
  ['GET /v1/assessments/{id}/attempts', T.assess, 'enrolled learner (own) / graders (?scope=all)', 'Attempt history', 200],
  ['POST /v1/attempts/{id}/submit', T.assess, 'attempt owner', 'Submit answers; graded server-side by the Python service (idempotent)', 200],
  ['GET /v1/attempts/{id}', T.assess, 'attempt owner or course graders', 'Attempt status and score', 200],
  ['POST /v1/attempts/{id}/regrade', T.grade, 'assessor,instructor of the course, admin', 'Re-evaluate a graded attempt deterministically (reason required)', 200],

  ['GET /v1/courses/{id}/rubrics', T.assign, 'course staff', 'List rubrics', 200],
  ['POST /v1/courses/{id}/rubrics', T.assign, 'course editors', 'Create a rubric with criteria', 201],
  ['GET /v1/courses/{id}/assignments', T.assign, 'enrolled learner or course staff', 'List assignments', 200],
  ['POST /v1/courses/{id}/assignments', T.assign, 'course editors', 'Create an assignment', 201],
  ['GET /v1/assignments/{id}', T.assign, 'enrolled learner or course staff', 'Assignment, rubric criteria and my submissions/feedback', 200],
  ['GET /v1/assignments/{id}/calendar.ics', T.assign, 'enrolled learner or course staff', 'SANDBOX calendar: .ics file for the assignment deadline (404 when no deadline)', 200],
  ['POST /v1/assignments/{id}/submissions', T.assign, 'enrolled learner', 'Submit work (deadline, limit and duplicate-content protection)', 201],
  ['GET /v1/assignments/{id}/submissions', T.grade, 'assessor,instructor of the course, admin', 'Submissions for an assignment (paginated)', 200],
  ['GET /v1/me/submissions', T.assign, 'user', 'My submissions and grades', 200],
  ['GET /v1/grading/queue', T.grade, 'assessor,instructor,admin', 'Latest ungraded submissions in the caller\'s courses', 200],
  ['GET /v1/submissions/{id}', T.grade, 'submission owner or course graders', 'Submission with rubric, grade and feedback', 200],
  ['POST /v1/submissions/{id}/grade', T.grade, 'assessor,instructor of the course, admin (not the author of the work)', 'Grade with rubric scores; revisions require a reason and are kept in history', 200],
  ['GET /v1/submissions/{id}/history', T.grade, 'course graders', 'Grade revision history', 200],

  ['GET /v1/courses/{id}/certificate/eligibility', T.cert, 'enrolled learner', 'Per-requirement certificate eligibility', 200],
  ['POST /v1/courses/{id}/certificate', T.cert, 'enrolled learner', 'Claim certificate; issued only if the server verifies all requirements (idempotent)', 201],
  ['GET /v1/me/certificates', T.cert, 'user', 'My certificates', 200],
  ['GET /v1/certificates/verify/{code}', T.cert, 'public', 'Public certificate verification (minimal data)', 200],
  ['POST /v1/certificates/{id}/revoke', T.cert, 'admin', 'Revoke a certificate', 200],

  ['POST /v1/courses/{id}/videos', T.media, 'course editors', 'Register a video with the MOCK streaming provider', 201],
  ['GET /v1/courses/{id}/videos', T.media, 'course staff', 'List videos', 200],
  ['GET /v1/stream/{assetId}', T.media, 'signed token (query)', 'MOCK stream manifest; validates signed, expiring playback token', 200],
  ['POST /v1/files', T.media, 'user', 'Upload a file (raw body, headers x-filename, x-content-type, x-purpose; max 5 MB; allow-listed types)', 201],
  ['GET /v1/files/{id}', T.media, 'owner, course staff/graders, or learner with unlocked lesson', 'Download a file', 200],
  ['POST /v1/courses/{id}/checkout', T.media, 'user', 'Create a SANDBOX payment for a paid course (idempotent per learner+course)', 201],
  ['POST /v1/sandbox/payments/{ref}/pay', T.media, 'payment owner (disabled in production)', 'SANDBOX: simulate the provider sending a signed webhook', 200],
  ['POST /v1/webhooks/payments', T.media, 'HMAC signature (x-signature)', 'Payment webhook: signature + timestamp verified, idempotent by event id', 200],

  ['GET /v1/me/notifications', T.notify, 'user', 'My notifications + unread count', 200],
  ['POST /v1/me/notifications/read-all', T.notify, 'user', 'Mark all read', 200],
  ['POST /v1/me/notifications/{id}/read', T.notify, 'user', 'Mark one read', 200],
  ['GET /v1/courses/{id}/analytics', T.notify, 'course staff', 'Completion, progress distribution and at-risk learners (computed by FastAPI, transparent rules)', 200],

  ['GET /v1/admin/reports/overview', T.admin, 'admin', 'Platform-wide report', 200],
  ['GET /v1/admin/users', T.admin, 'admin', 'Users (paginated, search q)', 200],
  ['POST /v1/admin/users', T.admin, 'admin', 'Create a user with roles', 201],
  ['PUT /v1/admin/users/{id}/roles', T.admin, 'admin', 'Replace a user\'s roles (effective immediately)', 200],
  ['PUT /v1/admin/users/{id}/status', T.admin, 'admin', 'Enable/disable a user (disabling revokes sessions)', 200],
  ['GET /v1/admin/audit-logs', T.admin, 'admin', 'Audit trail (paginated; filter by action/entityType)', 200],
  ['GET /v1/admin/enrollments', T.admin, 'admin', 'Enrollment oversight', 200],
  ['GET /v1/admin/jobs', T.admin, 'admin', 'Background jobs incl. dead jobs', 200],
  ['POST /v1/admin/jobs/{id}/retry', T.admin, 'admin', 'Requeue a dead job (controlled recovery)', 200],
  ['GET /v1/admin/integrity', T.admin, 'admin', 'Read-only data-integrity audit (score mismatches, over-limit attempts, desynced progress, ineligible certificates)', 200],
  ['GET /v1/admin/email-outbox', T.admin, 'admin', 'SANDBOX email outbox', 200],
];

/** Realistic request/response examples for the Assessment-13 core APIs. */
export const EXAMPLES: Record<string, { body?: unknown; response?: unknown }> = {
  'POST /v1/auth/register': { body: { email: 'ada@example.test', password: 'Passw0rd!', fullName: 'Ada Lovelace' }, response: { data: { accessToken: '<jwt>', user: { id: '…', email: 'ada@example.test', fullName: 'Ada Lovelace', roles: ['learner'] } } } },
  'POST /v1/auth/login': { body: { email: 'learner1@edusphere.test', password: 'Passw0rd!' }, response: { data: { accessToken: '<jwt>', user: { id: '…', roles: ['learner'] } } } },
  'POST /v1/courses': { body: { title: 'Intro to X', description: '…', priceCents: 0, sequential: true }, response: { data: { id: 'c3f1…' } } },
  'GET /v1/courses': { response: { data: [{ id: '…', title: 'Introduction to Web Development', priceCents: 0, lessonCount: 5 }], meta: { page: 1, pageSize: 20, total: 2, totalPages: 1 } } },
  'POST /v1/topics/{id}/lessons': { body: { title: 'HTML Structure', body: 'Lesson text…', contentType: 'text', durationMin: 8 }, response: { data: { id: '…' } } },
  'POST /v1/courses/{id}/enroll': { response: { data: { enrollmentId: '…', status: 'active' } } },
  'GET /v1/courses/{id}/learn': { response: { data: { course: { id: '…', title: '…' }, progressPct: 20, topics: [{ id: '…', title: 'Foundations', lessons: [{ id: '…', title: 'How the Web Works', state: 'completed', reasons: [] }, { id: '…', title: 'HTML Structure', state: 'unlocked', reasons: [] }, { id: '…', title: 'Styling with CSS', state: 'locked', reasons: ['PREVIOUS_LESSON_INCOMPLETE'] }] }] } } },
  'GET /v1/lessons/{id}': { response: { error: { code: 'LESSON_LOCKED', message: 'This lesson is locked', details: { reasons: ['PREVIOUS_LESSON_INCOMPLETE'] }, requestId: '…' } } },
  'POST /v1/lessons/{id}/complete': { response: { data: { completedLessons: 2, totalLessons: 5, progressPct: 40 } } },
  'POST /v1/assessments/{id}/attempts': { response: { data: { attemptId: '…', attemptNo: 1, status: 'in_progress', maxAttempts: 3, expiresAt: null, questions: [{ id: '…', prompt: '…', kind: 'single', points: 1, options: [{ id: '…', label: '404' }] }] } } },
  'POST /v1/attempts/{id}/submit': { body: { answers: [{ questionId: '<uuid>', selectedOptionIds: ['<uuid>'] }] }, response: { data: { id: '…', status: 'graded', scorePct: '100.00', points: '4.00', maxPoints: '4.00', passed: true } } },
  'POST /v1/assignments/{id}/submissions': { body: { body: 'My essay…', fileId: null }, response: { data: { id: '…', versionNo: 1, duplicate: false } } },
  'POST /v1/submissions/{id}/grade': { body: { scores: [{ criterionId: '<uuid>', points: 9, comment: 'Accurate' }, { criterionId: '<uuid>', points: 8.5 }], feedback: 'Clear and accurate.' }, response: { data: { gradeId: '…', revision: 1, points: '17.50', max_points: '20.00', scorePct: '87.50', passed: true } } },
  'POST /v1/attempts/{id}/regrade': { body: { reason: 'Verify answer key after content review' }, response: { data: { status: 'graded', scorePct: '100.00' } } },
  'GET /v1/courses/{id}/certificate/eligibility': { response: { data: { eligible: false, lessons: { done: 3, total: 5 }, assessments: [{ id: '…', title: 'Foundations Quiz', passed: true }], assignments: [{ id: '…', title: 'Reflection Essay', passed: false }], certificate: null } } },
  'POST /v1/courses/{id}/certificate': { response: { data: { id: '…', serial: 'EDU-2026-9C3A71BE', verificationCode: '0123456789ABCDEF0123', issuedAt: '2026-11-28T10:00:00Z', alreadyIssued: false } } },
  'GET /v1/certificates/verify/{code}': { response: { data: { valid: true, recipient: 'Lia Learner', courseTitle: 'Introduction to Web Development', serial: 'EDU-2026-9C3A71BE', issuedAt: '2026-11-28T10:00:00Z', revokedAt: null } } },
  'POST /v1/webhooks/payments': { body: { id: 'evt_123', type: 'payment.succeeded', data: { providerRef: 'sbx_…', amountCents: 4900 } } },
};

const ERRORS: Record<string, string> = {
  '400': 'VALIDATION_ERROR — input failed server-side validation', '401': 'UNAUTHENTICATED — missing/invalid/expired token', '403': 'FORBIDDEN / NOT_ENROLLED / LESSON_LOCKED / ATTEMPT_LIMIT_REACHED / DEADLINE_PASSED / CERTIFICATE_NOT_ELIGIBLE',
  '404': 'NOT_FOUND — also returned for resources the caller may not know exist', '409': 'CONFLICT / INVALID_STATE / ALREADY_GRADED / DUPLICATE', '503': 'SERVICE_UNAVAILABLE — Python processing service unreachable (safe to retry)',
};

const ID = { type: 'string', format: 'uuid' };

export function buildOpenApi(routes: RouteInfo[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const row of ROWS) {
    const [key, tag, access, summary, ok] = row;
    const [method, path] = key.split(' ');
    const ex = EXAMPLES[key];
    const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: m[1] === 'code' || m[1] === 'ref' || m[1] === 'assetId' ? { type: 'string' } : m[1] === 'version' ? { type: 'integer' } : ID }));
    const paged = /paginated|pagination|Catalog|queue/i.test(summary) || key === 'GET /v1/courses';
    const op: Record<string, unknown> = {
      tags: [tag], summary, operationId: (method.toLowerCase() + path.replace(/[{}]/g, '').replace(/[^A-Za-z0-9]+/g, '_')).replace(/_$/, ''),
      description: `**Access:** ${access}. Authorization is enforced server-side (role + resource ownership/enrollment).`,
      parameters: [...params, ...(paged ? [{ name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } }, { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } }] : [])],
      ...(access === 'public' || access.startsWith('signed') || access.startsWith('HMAC') ? { security: [] } : { security: [{ bearerAuth: [] }] }),
      responses: {
        [String(ok)]: { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/Envelope' }, ...(ex?.response ? { example: ex.response } : {}) } } },
        ...Object.fromEntries((access === 'public' ? ['400', '404'] : ['400', '401', '403', '404', '409', '503']).map((c) => [c, { description: ERRORS[c], content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }])),
      },
    };
    if (['POST', 'PUT', 'PATCH'].includes(method) && path !== '/v1/files') {
      op.requestBody = { required: false, content: { 'application/json': { schema: { type: 'object' }, ...(ex?.body ? { example: ex.body } : {}) } } };
    }
    (paths[path] ??= {})[method.toLowerCase()] = op;
  }
  return {
    openapi: '3.0.3',
    info: { title: 'EduSphere API', version: '1.0.0', description: 'Learning management API. All timestamps ISO-8601 UTC. Error format: { error: { code, message, details?, requestId } }. Success format: { data, meta? } with pagination meta { page, pageSize, total, totalPages }. Every response carries an x-request-id header.' },
    servers: [{ url: 'http://localhost:4010', description: 'Local development' }],
    tags: Object.values(T).map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        Envelope: { type: 'object', properties: { data: {}, meta: { type: 'object', properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } } } } },
        Error: { type: 'object', properties: { error: { type: 'object', required: ['code', 'message', 'requestId'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } } },
      },
    },
    'x-route-count': routes.length,
  };
}

export function buildPostman(spec: ReturnType<typeof buildOpenApi>) {
  const folders = new Map<string, unknown[]>();
  for (const [path, ops] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(ops as Record<string, any>)) {
      const url = path.replace(/\{(\w+)\}/g, ':$1');
      const key = `${method.toUpperCase()} ${path}`;
      const isPublic = (op.security ?? []).length === 0;
      const item: any = {
        name: `${method.toUpperCase()} ${path}`,
        request: {
          method: method.toUpperCase(),
          header: [{ key: 'content-type', value: 'application/json' }, ...(isPublic ? [] : [{ key: 'Authorization', value: 'Bearer {{accessToken}}' }])],
          url: { raw: `{{baseUrl}}${url}`, host: ['{{baseUrl}}'], path: url.split('/').filter(Boolean), variable: [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ key: m[1], value: `{{${m[1]}}}` })) },
          description: op.summary + ' — ' + op.description,
          ...(op.requestBody ? { body: { mode: 'raw', raw: JSON.stringify(op.requestBody.content['application/json'].example ?? {}, null, 2) } } : {}),
        },
        response: [],
      };
      if (path === '/v1/auth/login') item.event = [{ listen: 'test', script: { type: 'text/javascript', exec: ["const b = pm.response.json(); if (b.data) pm.collectionVariables.set('accessToken', b.data.accessToken);"] } }];
      void key;
      const tag = op.tags[0];
      folders.set(tag, [...(folders.get(tag) ?? []), item]);
    }
  }
  return {
    info: { name: 'EduSphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json', description: 'Generated from openapi.json. Run "POST /v1/auth/login" first (demo: learner1@edusphere.test / Passw0rd!); it stores {{accessToken}}.' },
    variable: [{ key: 'baseUrl', value: 'http://localhost:4010' }, { key: 'accessToken', value: '' }],
    item: [...folders.entries()].map(([name, item]) => ({ name, item })),
  };
}
