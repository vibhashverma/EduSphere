"""Generates diagrams from the REAL database schema and the documented architecture.
  python scripts/make_diagrams.py        (needs the dev DB on :5440 and matplotlib + psycopg2)
Outputs: database/diagrams/er.mmd (Mermaid), docs/diagrams/{er,architecture,dataflow,authz}.png
"""
import os
import pathlib
import psycopg2
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "diagrams"
OUT.mkdir(parents=True, exist_ok=True)
(ROOT / "database" / "diagrams").mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------- schema introspection
env = dict(l.strip().split("=", 1) for l in (ROOT / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
conn = psycopg2.connect(env["DATABASE_URL"])
cur = conn.cursor()
cur.execute("select table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema='public' order by table_name, ordinal_position")
cols = {}
for t, c, d, n in cur.fetchall():
    cols.setdefault(t, []).append((c, d, n))
cur.execute("""select tc.table_name, kcu.column_name, ccu.table_name from information_schema.table_constraints tc
  join information_schema.key_column_usage kcu on tc.constraint_name=kcu.constraint_name and tc.table_schema=kcu.table_schema
  join information_schema.constraint_column_usage ccu on ccu.constraint_name=tc.constraint_name and ccu.table_schema=tc.table_schema
  where tc.constraint_type='FOREIGN KEY' and tc.table_schema='public'""")
fks = sorted(set(cur.fetchall()))
cur.execute("select tc.table_name, kcu.column_name from information_schema.table_constraints tc join information_schema.key_column_usage kcu on tc.constraint_name=kcu.constraint_name where tc.constraint_type='PRIMARY KEY' and tc.table_schema='public'")
pks = set(cur.fetchall())
cur.execute("select count(*) from pg_indexes where schemaname='public'")
n_idx = cur.fetchone()[0]
tables = sorted(t for t in cols if t != "schema_migrations")

# ---------------------------------------------------------------- Mermaid ER (all columns)
lines = ["erDiagram"]
for a, col, b in fks:
    lines.append(f"  {b} ||--o{{ {a} : \"{col}\"")
for t in tables:
    lines.append(f"  {t} {{")
    for c, d, n in cols[t]:
        key = " PK" if (t, c) in pks else (" FK" if any(f[0] == t and f[1] == c for f in fks) else "")
        lines.append(f"    {d.replace(' ', '_')} {c}{key}")
    lines.append("  }")
(ROOT / "database" / "diagrams" / "er.mmd").write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"ER: {len(tables)} tables, {len(fks)} foreign keys, {n_idx} indexes")

# ---------------------------------------------------------------- ER PNG (grouped by domain)
GROUPS = [
    ("Identity & access", ["users", "roles", "user_roles", "refresh_tokens", "course_staff"], "#dbeafe"),
    ("Course hierarchy", ["courses", "course_versions", "topics", "lessons", "lesson_prerequisites", "videos", "files"], "#dcfce7"),
    ("Enrollment & progress", ["enrollments", "lesson_progress", "payments", "webhook_events"], "#fef9c3"),
    ("Assessments", ["assessments", "assessment_versions", "assessment_questions", "question_options", "attempts", "attempt_answers"], "#fde2e2"),
    ("Assignments & grading", ["rubrics", "rubric_criteria", "assignments", "submissions", "grades", "rubric_scores", "grade_history"], "#ede9fe"),
    ("Outcomes & operations", ["certificates", "notifications", "notification_preferences", "email_outbox", "audit_logs", "activity_events", "jobs"], "#fce7f3"),
]
assert set(sum([g[1] for g in GROUPS], [])) == set(tables), set(tables) ^ set(sum([g[1] for g in GROUPS], []))
fig, ax = plt.subplots(figsize=(22, 16))
ax.set_xlim(0, 22); ax.set_ylim(0, 16); ax.axis("off")
pos, patches = {}, {}
gx = [0.3, 7.6, 14.9]
gy = [15.2, 7.6]
ROW = 1.55
for gi, (name, tbs, color) in enumerate(GROUPS):
    x0, y0 = gx[gi % 3], gy[gi // 3]
    rows = (len(tbs) + 1) // 2
    h = rows * ROW + 0.7
    ax.add_patch(FancyBboxPatch((x0 - 0.1, y0 - h + 0.35), 7.0, h, boxstyle="round,pad=0.02", fc=color, ec="#94a3b8", alpha=0.35))
    ax.text(x0 + 0.05, y0 + 0.1, name, fontsize=12, fontweight="bold", color="#0f172a")
    for i, t in enumerate(tbs):
        cx, cy = x0 + (i % 2) * 3.5 + 1.7, y0 - 0.85 - (i // 2) * ROW
        pos[t] = (cx, cy)
        body = "\n".join(f"{'*' if (t, c) in pks else '->' if any(f[0]==t and f[1]==c for f in fks) else '  '} {c}" for c, _, _ in cols[t][:5])
        extra = f"\n   ... +{len(cols[t]) - 5} cols" if len(cols[t]) > 5 else ""
        patches[t] = FancyBboxPatch((cx - 1.65, cy - 0.75), 3.3, 1.35, boxstyle="round,pad=0.02", fc="white", ec="#475569", lw=1)
        ax.add_patch(patches[t])
        ax.text(cx, cy + 0.42, t, ha="center", va="center", fontsize=8.5, fontweight="bold", color="#1d44b8")
        ax.text(cx - 1.55, cy + 0.28, body + extra, ha="left", va="top", fontsize=5.6, family="monospace", color="#334155")
HUB = {"users", "courses"}  # FKs to these two are ubiquitous; omitted from the picture (listed in the legend) to keep it readable
drawn = 0
for a, col, b in fks:
    if a in pos and b in pos and a != b and b not in HUB:
        ax.add_patch(FancyArrowPatch(pos[b], pos[a], arrowstyle="-|>", mutation_scale=8, lw=0.8, color="#475569", alpha=0.7, connectionstyle="arc3,rad=0.12", patchA=patches[b], patchB=patches[a], shrinkA=0, shrinkB=0))
        drawn += 1
ax.text(0.3, 0.55, f"EduSphere schema: {len(tables)} tables, {len(fks)} foreign keys, {n_idx} indexes (generated from PostgreSQL information_schema).   * = primary key,  -> = foreign key.", fontsize=10, color="#334155")
ax.text(0.3, 0.1, f"Arrows show {drawn} FKs between domain tables. FKs to users / courses (owner_id, user_id, created_by, assessor_id, course_id ...) are omitted for readability. Full columns: database/diagrams/er.mmd", fontsize=9, color="#64748b")
fig.savefig(OUT / "er.png", dpi=110, bbox_inches="tight"); plt.close(fig)


# ---------------------------------------------------------------- helpers for box diagrams
def box(ax, x, y, w, h, title, sub="", fc="#ffffff", ec="#1d44b8"):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.03", fc=fc, ec=ec, lw=1.6))
    ax.text(x + w / 2, y + h * (0.66 if sub else 0.5), title, ha="center", va="center", fontsize=10.5, fontweight="bold", color="#0f172a")
    if sub:
        ax.text(x + w / 2, y + h * 0.30, sub, ha="center", va="center", fontsize=7.6, color="#475569")


def arrow(ax, a, b, label="", rad=0.0, color="#334155"):
    ax.add_patch(FancyArrowPatch(a, b, arrowstyle="-|>", mutation_scale=13, lw=1.4, color=color, connectionstyle=f"arc3,rad={rad}"))
    if label:
        ax.text((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.12, label, ha="center", fontsize=7.5, color=color, backgroundcolor="white")


# ---------------------------------------------------------------- architecture
fig, ax = plt.subplots(figsize=(15, 8.5)); ax.set_xlim(0, 15); ax.set_ylim(0, 8.5); ax.axis("off")
ax.text(0.3, 8.15, "EduSphere — system architecture", fontsize=15, fontweight="bold")
box(ax, 0.4, 5.9, 2.6, 1.3, "Browser", "Learner · Instructor · Author\nAssessor · Admin", "#f1f5f9", "#64748b")
box(ax, 4.0, 5.9, 3.0, 1.3, "Next.js 16 (App Router)", "React 19 · TypeScript · Tailwind\nTanStack Query · zod forms\n:3000  (same-origin /api proxy)", "#eef4ff")
box(ax, 8.2, 5.9, 3.2, 1.3, "Express 5 REST API  :4010", "RBAC + resource-level authz\nservices · transactions · audit\nOpenAPI /docs · request IDs", "#eef4ff")
box(ax, 12.2, 5.9, 2.5, 1.3, "FastAPI  :8010", "STATELESS processing:\nMCQ/rubric grading, CSV import,\ncertificate prep, analytics", "#ecfdf5", "#047857")
box(ax, 8.2, 3.2, 3.2, 1.3, "Worker (same codebase)", "Postgres-backed job queue\nSKIP LOCKED · retries · dead jobs", "#fff7ed", "#c2410c")
box(ax, 4.0, 0.8, 3.4, 1.4, "PostgreSQL  (system of record)", "Owned ONLY by the Express API\nconstraints · triggers · transactions\naudit_logs · jobs", "#fef2f2", "#b91c1c")
box(ax, 11.6, 0.8, 3.2, 1.4, "Integrations (SANDBOX / MOCK)", "mock video provider · local object\nstorage adapter · email outbox ·\npayment sandbox + signed webhooks", "#faf5ff", "#7e22ce")
box(ax, 12.2, 3.2, 2.5, 1.3, "Redis", "NOT used — see DECISIONS.md\n(none available in dev env)", "#f1f5f9", "#94a3b8")
arrow(ax, (3.0, 6.55), (4.0, 6.55), "HTTPS")
arrow(ax, (7.0, 6.55), (8.2, 6.55), "REST /v1 + JWT")
arrow(ax, (11.4, 6.55), (12.2, 6.55), "service token\npure functions")
arrow(ax, (9.8, 5.9), (9.8, 4.5), "enqueue (same tx)")
arrow(ax, (8.2, 6.0), (6.2, 2.2), "SQL (pg)", rad=-0.1)
arrow(ax, (8.2, 3.6), (7.0, 2.2), "claims jobs", rad=0.1)
arrow(ax, (9.8, 3.2), (9.8, 2.0), "SQL (jobs table)")
arrow(ax, (11.6, 5.9), (13.0, 2.2), "signed URLs / webhooks", rad=-0.18, color="#7e22ce")
ax.text(0.4, 0.2, "Boundary rule: FastAPI never reads PostgreSQL — the API sends inputs and persists results, so there is one authoritative copy of every entity.", fontsize=9, color="#334155")
fig.savefig(OUT / "architecture.png", dpi=120, bbox_inches="tight"); plt.close(fig)

# ---------------------------------------------------------------- data flow: take assessment -> grade -> certificate
fig, ax = plt.subplots(figsize=(15, 7.5)); ax.set_xlim(0, 15); ax.set_ylim(0, 7.5); ax.axis("off")
ax.text(0.3, 7.15, "Data flow — one learning journey (browser → database → browser)", fontsize=14, fontweight="bold")
cols_x = {"Browser": 1.2, "Next.js": 4.0, "Express API": 7.0, "PostgreSQL": 10.0, "FastAPI": 13.2}
for name, x in cols_x.items():
    box(ax, x - 1.0, 6.2, 2.0, 0.6, name, "", "#eef4ff"); ax.plot([x, x], [0.4, 6.2], ls="--", lw=0.8, color="#94a3b8")
steps = [
    ("Browser", "Next.js", "1 start attempt", 5.7), ("Next.js", "Express API", "POST /assessments/:id/attempts (JWT)", 5.4),
    ("Express API", "PostgreSQL", "BEGIN · lock enrollment · check lessons/limit/deadline · INSERT attempt", 5.0),
    ("Browser", "Next.js", "2 submit answers", 4.4), ("Next.js", "Express API", "POST /attempts/:id/submit", 4.1),
    ("Express API", "PostgreSQL", "lock attempt · validate · save answers · status=submitted · enqueue job · COMMIT", 3.7),
    ("Express API", "FastAPI", "grade (outside any lock, 3 s timeout, 1 retry)", 3.2), ("FastAPI", "Express API", "exact decimal score", 2.85),
    ("Express API", "PostgreSQL", "integrity check · lock · status=graded · audit · notify (idempotent)", 2.45),
    ("Express API", "Next.js", "result (or 'submitted' if grader down → worker retries)", 1.9), ("Next.js", "Browser", "score + attempt history", 1.55),
    ("Browser", "Express API", "3 claim certificate → server re-verifies ALL requirements under lock → FastAPI prepares data → INSERT (unique)", 0.9),
]
for a, b, label, y in steps:
    arrow(ax, (cols_x[a], y), (cols_x[b], y), "", color="#1d44b8" if a == "Browser" or b == "Browser" else "#334155")
    ax.text((cols_x[a] + cols_x[b]) / 2, y + 0.1, label, ha="center", fontsize=6.8, color="#0f172a", backgroundcolor="white")
fig.savefig(OUT / "dataflow.png", dpi=120, bbox_inches="tight"); plt.close(fig)

# ---------------------------------------------------------------- authorization flow
fig, ax = plt.subplots(figsize=(15, 5.2)); ax.set_xlim(0, 15); ax.set_ylim(0, 5.2); ax.axis("off")
ax.text(0.3, 4.85, "Server-side authorization pipeline (every request)", fontsize=14, fontweight="bold")
stages = [("1 Request ID", "x-request-id\nstructured log"), ("2 Authenticate", "verify JWT (HS256)\nload CURRENT roles/status\nfrom DB"), ("3 Role gate", "requireRole(...)\n403 if missing"),
          ("4 Resource check", "owner / course_staff\n/ enrollment (404 hides\nexistence)"), ("5 Business rules", "unlock · prerequisites ·\nattempt limit · deadline\n(in a transaction)"), ("6 Audit + response", "audit_logs row\nconsistent error shape")]
for i, (t, s) in enumerate(stages):
    x = 0.3 + i * 2.45
    box(ax, x, 1.6, 2.2, 2.3, t, s, "#eef4ff" if i % 2 == 0 else "#ecfdf5", "#1d44b8" if i % 2 == 0 else "#047857")
    if i < len(stages) - 1:
        arrow(ax, (x + 2.2, 2.75), (x + 2.45, 2.75))
ax.text(0.3, 0.8, "The browser can hide buttons, but it can never grant access: forged state, extra body fields and direct API calls all hit stages 2–5.", fontsize=9.5, color="#334155")
fig.savefig(OUT / "authz.png", dpi=120, bbox_inches="tight"); plt.close(fig)
print("diagrams written to", OUT)
