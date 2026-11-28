import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { as, buildCourse, db, makeUser, resetDb, type Fixture } from './helpers.js';

afterAll(() => db.end());
let f: Fixture;
beforeEach(async () => { await resetDb(); f = await buildCourse({ assignmentDue: new Date(Date.now() + 7 * 86400_000).toISOString() }); });

const sample = readFileSync(path.resolve(__dirname, '../../grading/samples/questions.csv'), 'utf8');

describe('CSV question import (Python utility wired into authoring)', () => {
  it('previews a valid question bank without saving anything', async () => {
    const r = await as(f.instructor).post(`/v1/assessments/${f.assessmentId}/import-csv`, { csv: sample });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ imported: 3, rejected: 0 });
    expect(r.body.data.questions[1]).toMatchObject({ kind: 'multi', points: 2 });
    expect((await as(f.instructor).get(`/v1/assessments/${f.assessmentId}`)).body.data.questions).toHaveLength(2); // unchanged
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action='assessment.import_csv_preview'`)).rows[0].n).toBe(1);
  });
  it('reports bad rows with line numbers and keeps good ones', async () => {
    const csv = 'prompt,kind,points,option_1,option_2,correct\nGood?,single,1,a,b,1\nBad?,single,1,a,b,5\n';
    const r = await as(f.instructor).post(`/v1/assessments/${f.assessmentId}/import-csv`, { csv });
    expect(r.body.data).toMatchObject({ imported: 1, rejected: 1 });
    expect(r.body.data.errors[0].line).toBe(3);
  });
  it('rejects a structurally invalid file with the validation message (400, not a masked 503)', async () => {
    const r = await as(f.instructor).post(`/v1/assessments/${f.assessmentId}/import-csv`, { csv: 'prompt,kind\nx,y\n' });
    expect(r.status).toBe(400); expect(r.body.error.message).toMatch(/missing required column/);
    expect((await as(f.instructor).post(`/v1/assessments/${f.assessmentId}/import-csv`, { csv: '' })).status).toBe(400);
  });
  it('only course editors may import', async () => {
    expect((await as(f.learner).post(`/v1/assessments/${f.assessmentId}/import-csv`, { csv: sample })).status).toBe(403);
    const other = await makeUser(['instructor']);
    expect((await as(other).post(`/v1/assessments/${f.assessmentId}/import-csv`, { csv: sample })).status).toBe(403);
  });
});

describe('calendar sandbox (.ics deadline export)', () => {
  it('enrolled learners get a valid RFC 5545 file; nothing is sent anywhere', async () => {
    await as(f.learner).post(`/v1/courses/${f.courseId}/enroll`);
    const r = await as(f.learner).get(`/v1/assignments/${f.assignmentId}/calendar.ics`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/calendar/);
    expect(r.text).toMatch(/^BEGIN:VCALENDAR\r\n/); expect(r.text).toMatch(/SUMMARY:Due: Essay/); expect(r.text).toMatch(/DTSTART:\d{8}T\d{6}Z/); expect(r.text).toMatch(/END:VCALENDAR\r\n$/);
  });
  it('requires enrollment; 404 when the assignment has no deadline', async () => {
    expect((await as(f.learner2).get(`/v1/assignments/${f.assignmentId}/calendar.ics`)).status).toBe(403);
    await db.query('UPDATE assignments SET due_at = NULL');
    expect((await as(f.instructor).get(`/v1/assignments/${f.assignmentId}/calendar.ics`)).status).toBe(404);
  });
});
