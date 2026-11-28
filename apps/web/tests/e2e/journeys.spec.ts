import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'Passw0rd!';
const API = process.env.E2E_API_URL ?? 'http://localhost:3000/api';
// Next.js injects its own role=alert route announcer; ignore it.
const alertOf = (page: Page) => page.locator('[role=alert]:not(#__next-route-announcer__)');

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/dashboard/);
}

async function apiToken(request: import('@playwright/test').APIRequestContext, email: string) {
  const r = await request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
  return (await r.json()).data.accessToken as string;
}

test.describe('authentication & validation', () => {
  test('shows visible validation errors and a safe server error', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Email is required')).toBeVisible();
    await expect(page.getByText('Password is required')).toBeVisible();
    await page.getByLabel('Email').fill('learner1@edusphere.test');
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(alertOf(page)).toContainText('Invalid email or password');
  });

  test('registration creates a learner account and lands on the dashboard', async ({ page }) => {
    await page.goto('/register');
    await page.getByLabel('Full name').fill('E2E Learner');
    await page.getByLabel('Email').fill(`e2e-${Date.now()}@example.test`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: /Welcome, E2E/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Manage courses' })).toHaveCount(0); // role-based navigation
  });

  test('session survives a full reload (refresh-cookie rotation) and sign-out ends it', async ({ page }) => {
    await login(page, 'learner1@edusphere.test');
    await page.reload();
    await expect(page.getByRole('heading', { name: /Welcome, Lena/ })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/login/);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/login/);
  });
});

test.describe('learner journey: catalog -> enroll -> sequential lessons', () => {
  test('a new learner enrolls, is locked out of later lessons, and unlocks them in order', async ({ page, request }) => {
    const email = `journey-${Date.now()}@example.test`;
    await page.goto('/register');
    await page.getByLabel('Full name').fill('Journey Learner');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/dashboard/);

    await page.getByRole('link', { name: 'Catalog' }).first().click();
    await page.getByLabel('Search courses').fill('Web Development');
    await expect(page.getByRole('link', { name: 'Introduction to Web Development' })).toBeVisible();
    await page.getByRole('link', { name: 'Introduction to Web Development' }).click();
    await page.getByRole('button', { name: 'Enroll for free' }).click();
    await expect(page).toHaveURL(/\/learn\//);

    const outline = page.getByRole('navigation', { name: 'Course outline' });
    await expect(outline.locator('[aria-disabled="true"]')).toHaveCount(4); // lessons 2-5 locked
    await expect(page.getByRole('heading', { name: 'How the Web Works' })).toBeVisible();

    // complete lesson 1 -> lesson 2 unlocks
    await page.getByRole('button', { name: 'Mark as complete' }).click();
    await expect(page.getByText('Lesson marked complete.')).toBeVisible();
    await expect(outline.locator('[aria-disabled="true"]')).toHaveCount(3);
    await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '20');

    // CAPSTONE (browser + API manipulation): jump straight to a locked lesson and call the API directly
    const token = await apiToken(request, email);
    const outlineJson = await (await request.get(`${API}/courses/${page.url().split('/learn/')[1].split('?')[0]}/learn`, { headers: { authorization: `Bearer ${token}` } })).json();
    const lessons = outlineJson.data.topics.flatMap((t: { lessons: { id: string; state: string }[] }) => t.lessons);
    const locked = lessons.find((l: { state: string }) => l.state === 'locked');
    const direct = await request.post(`${API}/lessons/${locked.id}/complete`, { headers: { authorization: `Bearer ${token}` }, data: { state: 'unlocked', completed: true } });
    expect(direct.status()).toBe(403);
    expect((await direct.json()).error.code).toBe('LESSON_LOCKED');
    await page.goto(`${page.url().split('?')[0]}?lesson=${locked.id}`);
    await expect(page.getByText('This lesson is locked.')).toBeVisible();
  });
});

test.describe('role-based access', () => {
  test('learners are blocked from staff/admin areas in the UI (and by the API)', async ({ page, request }) => {
    await login(page, 'learner1@edusphere.test');
    await page.goto('/admin');
    await expect(alertOf(page)).toContainText('does not have access');
    await page.goto('/manage');
    await expect(alertOf(page)).toContainText('does not have access');
    const token = await apiToken(request, 'learner1@edusphere.test');
    for (const p of ['/admin/users', '/admin/audit-logs', '/grading/queue']) {
      expect((await request.get(`${API}${p}`, { headers: { authorization: `Bearer ${token}` } })).status()).toBe(403);
    }
  });

  test('instructor builds a course; admin sees the change in the audit log', async ({ page }) => {
    await login(page, 'instructor@edusphere.test');
    await page.getByRole('link', { name: 'Manage courses' }).click();
    await page.getByRole('button', { name: 'New course' }).click();
    const title = `E2E Course ${Date.now()}`;
    await page.getByLabel('Title').fill(title);
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.getByLabel('New topic title').fill('Intro topic');
    await page.getByRole('button', { name: 'Add topic' }).click();
    await expect(page.getByRole('heading', { name: 'Intro topic' })).toBeVisible();
    await page.getByLabel('New lesson title').fill('First lesson');
    await page.getByRole('button', { name: 'Add lesson' }).click();
    await expect(page.getByText('First lesson')).toBeVisible();
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(page.getByText('Published a new version')).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await login(page, 'admin@edusphere.test');
    await page.getByRole('link', { name: 'Admin' }).click();
    await page.getByRole('tab', { name: 'Audit log' }).click();
    await page.getByLabel(/Filter by exact action/).fill('course.publish');
    await expect(page.getByRole('cell', { name: 'course.publish' }).first()).toBeVisible();
  });
});

test.describe('assessments, grading & certificate (seeded learners)', () => {
  test('learner sees attempt history with exact scores; completed learner has a verifiable certificate', async ({ page, context }) => {
    await login(page, 'learner1@edusphere.test');
    await page.getByRole('link', { name: 'Continue' }).first().click();
    await page.getByRole('link', { name: 'History' }).first().click();
    await expect(page.getByRole('heading', { name: 'Foundations Quiz' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Attempt history' })).toContainText('Passed');
    await context.clearCookies();

    const p2 = await context.newPage();
    await login(p2, 'learner3@edusphere.test');
    await p2.getByRole('link', { name: 'Certificates' }).click();
    await expect(p2.getByText('Certificate of completion')).toBeVisible();
    await p2.getByRole('link', { name: 'Public verification page' }).click();
    await expect(p2.getByText('Valid certificate')).toBeVisible();
  });

  test('assessor grades a seeded submission through the UI rubric with validation', async ({ page }) => {
    await login(page, 'assessor@edusphere.test');
    await page.getByRole('link', { name: 'Grading', exact: true }).click();
    const row = page.getByRole('row').filter({ hasText: 'Reflection Essay' }).first();
    await expect(row).toBeVisible(); // seeded submission by learner1 must be waiting (strict: no vacuous pass)
    await row.getByRole('link', { name: 'Grade' }).click();
    await page.getByRole('button', { name: 'Save grade' }).click();
    await expect(page.getByText('Enter a score').first()).toBeVisible();
    await page.getByLabel(/Score \/ 10/).nth(0).fill('11');
    await page.getByRole('button', { name: 'Save grade' }).click();
    await expect(page.getByText('Must be between 0 and 10')).toBeVisible();
  });

  test('instructor analytics shows transparent at-risk rules', async ({ page }) => {
    await login(page, 'instructor@edusphere.test');
    await page.getByRole('link', { name: 'Manage courses' }).click();
    await page.getByRole('link', { name: 'Introduction to Web Development' }).click();
    await page.getByRole('tab', { name: 'Analytics' }).click();
    await expect(page.getByText('Completion rate')).toBeVisible();
    await expect(page.getByText('no machine learning')).toBeVisible();
  });
});

test.describe('accessibility basics', () => {
  test('pages have a skip link, landmarks, labelled controls and keyboard-reachable navigation', async ({ page }) => {
    await page.goto('/courses');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await expect(page.getByRole('search')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await expect(page.getByLabel('Search courses')).toBeVisible();
  });
  test('layout is usable on a phone viewport (no horizontal scroll)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/courses');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });
});
