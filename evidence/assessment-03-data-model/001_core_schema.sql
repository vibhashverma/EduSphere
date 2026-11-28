-- EduSphere core schema. PostgreSQL is the system of record.
-- Ownership: Express API owns ALL tables. FastAPI is stateless (no DB access).

CREATE TABLE roles (name text PRIMARY KEY);
INSERT INTO roles(name) VALUES ('learner'),('instructor'),('author'),('assessor'),('admin');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email));

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL REFERENCES roles(name),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens(user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens(family_id);

-- Courses ------------------------------------------------------------------
CREATE TABLE courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  owner_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','published','archived')),
  sequential boolean NOT NULL DEFAULT true,
  price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (length(currency) = 3),
  current_version integer NOT NULL DEFAULT 0,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX courses_status_idx ON courses(status);
CREATE INDEX courses_owner_idx ON courses(owner_id);

-- Resource-level staff assignment (owner is implicitly staff).
CREATE TABLE course_staff (
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('instructor','author','assessor')),
  PRIMARY KEY (course_id, user_id, role)
);
CREATE INDEX course_staff_user_idx ON course_staff(user_id);

CREATE TABLE course_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  version integer NOT NULL,
  snapshot jsonb NOT NULL,
  note text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (course_id, version)
);

CREATE TABLE topics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  position integer NOT NULL CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX topics_course_idx ON topics(course_id, position);

CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  course_id uuid REFERENCES courses(id) ON DELETE SET NULL,
  purpose text NOT NULL CHECK (purpose IN ('lesson_material','submission')),
  storage_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes >= 0),
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_asset_id text NOT NULL,
  title text NOT NULL,
  duration_sec integer NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_asset_id)
);

CREATE TABLE lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id uuid NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  position integer NOT NULL CHECK (position >= 0),
  content_type text NOT NULL DEFAULT 'text' CHECK (content_type IN ('text','video','file')),
  body text NOT NULL DEFAULT '',
  video_id uuid REFERENCES videos(id) ON DELETE SET NULL,
  file_id uuid REFERENCES files(id) ON DELETE SET NULL,
  duration_min integer NOT NULL DEFAULT 5 CHECK (duration_min >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lessons_topic_idx ON lessons(topic_id, position);
CREATE INDEX lessons_course_idx ON lessons(course_id);

CREATE TABLE lesson_prerequisites (
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  prerequisite_lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  PRIMARY KEY (lesson_id, prerequisite_lesson_id),
  CHECK (lesson_id <> prerequisite_lesson_id)
);

-- Payments / enrollment -------------------------------------------------------
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  course_id uuid NOT NULL REFERENCES courses(id),
  provider text NOT NULL DEFAULT 'sandbox',
  provider_ref text NOT NULL UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Only one open (pending) checkout per learner+course.
CREATE UNIQUE INDEX payments_one_pending_uq ON payments(user_id, course_id) WHERE status = 'pending';

CREATE TABLE webhook_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES courses(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  payment_id uuid REFERENCES payments(id),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (user_id, course_id)
);
CREATE INDEX enrollments_course_idx ON enrollments(course_id);

CREATE TABLE lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed')),
  last_position_sec integer NOT NULL DEFAULT 0 CHECK (last_position_sec >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (enrollment_id, lesson_id),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

-- Assessments (versioned) -------------------------------------------------------
CREATE TABLE assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  topic_id uuid REFERENCES topics(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  required boolean NOT NULL DEFAULT true,
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
  passing_pct numeric(5,2) NOT NULL DEFAULT 70 CHECK (passing_pct BETWEEN 0 AND 100),
  time_limit_min integer CHECK (time_limit_min IS NULL OR time_limit_min > 0),
  due_at timestamptz,
  published_version integer,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assessments_course_idx ON assessments(course_id);

CREATE TABLE assessment_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','retired')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  UNIQUE (assessment_id, version)
);

CREATE TABLE assessment_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES assessment_versions(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  prompt text NOT NULL CHECK (length(prompt) > 0),
  kind text NOT NULL CHECK (kind IN ('single','multi')),
  points integer NOT NULL DEFAULT 1 CHECK (points > 0)
);
CREATE INDEX assessment_questions_ver_idx ON assessment_questions(version_id, position);

CREATE TABLE question_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES assessment_questions(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  label text NOT NULL CHECK (length(label) > 0),
  is_correct boolean NOT NULL DEFAULT false
);
CREATE INDEX question_options_q_idx ON question_options(question_id, position);

-- Published versions are immutable (content governance, Assessment 10).
CREATE OR REPLACE FUNCTION guard_published_version() RETURNS trigger AS $$
DECLARE vstatus text; vid uuid;
BEGIN
  IF TG_TABLE_NAME = 'assessment_questions' THEN
    vid := COALESCE(NEW.version_id, OLD.version_id);
  ELSE
    SELECT version_id INTO vid FROM assessment_questions WHERE id = COALESCE(NEW.question_id, OLD.question_id);
  END IF;
  IF vid IS NULL THEN RETURN COALESCE(NEW, OLD); END IF; -- parent being cascade-deleted
  SELECT status INTO vstatus FROM assessment_versions WHERE id = vid;
  IF vstatus IS NOT NULL AND vstatus <> 'draft' THEN
    RAISE EXCEPTION 'assessment version % is % and immutable', vid, vstatus USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER guard_q BEFORE INSERT OR UPDATE OR DELETE ON assessment_questions FOR EACH ROW EXECUTE FUNCTION guard_published_version();
CREATE TRIGGER guard_o BEFORE INSERT OR UPDATE OR DELETE ON question_options FOR EACH ROW EXECUTE FUNCTION guard_published_version();

CREATE TABLE attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES assessments(id),
  version_id uuid NOT NULL REFERENCES assessment_versions(id),
  user_id uuid NOT NULL REFERENCES users(id),
  enrollment_id uuid NOT NULL REFERENCES enrollments(id),
  attempt_no integer NOT NULL CHECK (attempt_no >= 1),
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress','submitted','graded','regrade_pending','expired')),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  submitted_at timestamptz,
  graded_at timestamptz,
  points numeric(8,2),
  max_points numeric(8,2),
  score_pct numeric(5,2),
  passed boolean,
  grading_revision integer NOT NULL DEFAULT 0,
  UNIQUE (assessment_id, user_id, attempt_no)
);
-- At most one in-progress attempt per learner+assessment (duplicate-start protection).
CREATE UNIQUE INDEX attempts_one_open_uq ON attempts(assessment_id, user_id) WHERE status = 'in_progress';
CREATE INDEX attempts_user_idx ON attempts(user_id);
CREATE INDEX attempts_status_idx ON attempts(status);

CREATE TABLE attempt_answers (
  attempt_id uuid NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES assessment_questions(id),
  selected_option_ids uuid[] NOT NULL DEFAULT '{}',
  points_awarded numeric(8,2),
  PRIMARY KEY (attempt_id, question_id)
);

-- Assignments / rubrics / grading -------------------------------------------------
CREATE TABLE rubrics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rubric_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rubric_id uuid NOT NULL REFERENCES rubrics(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  title text NOT NULL,
  max_points numeric(6,2) NOT NULL CHECK (max_points > 0)
);

CREATE TABLE assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  topic_id uuid REFERENCES topics(id) ON DELETE SET NULL,
  rubric_id uuid NOT NULL REFERENCES rubrics(id),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  instructions text NOT NULL DEFAULT '',
  due_at timestamptz,
  allow_late boolean NOT NULL DEFAULT false,
  required boolean NOT NULL DEFAULT true,
  max_submissions integer NOT NULL DEFAULT 3 CHECK (max_submissions BETWEEN 1 AND 20),
  passing_pct numeric(5,2) NOT NULL DEFAULT 60 CHECK (passing_pct BETWEEN 0 AND 100),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assignments_course_idx ON assignments(course_id);

CREATE TABLE submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  version_no integer NOT NULL CHECK (version_no >= 1),
  body text NOT NULL DEFAULT '',
  file_id uuid REFERENCES files(id),
  content_hash text NOT NULL,
  is_late boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','graded')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, user_id, version_no)
);
CREATE INDEX submissions_status_idx ON submissions(status, submitted_at);

CREATE TABLE grades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL UNIQUE REFERENCES submissions(id) ON DELETE CASCADE,
  assessor_id uuid NOT NULL REFERENCES users(id),
  points numeric(8,2) NOT NULL CHECK (points >= 0),
  max_points numeric(8,2) NOT NULL CHECK (max_points > 0),
  score_pct numeric(5,2) NOT NULL,
  passed boolean NOT NULL,
  feedback text NOT NULL DEFAULT '',
  revision integer NOT NULL DEFAULT 1,
  graded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (points <= max_points)
);
CREATE TABLE rubric_scores (
  grade_id uuid NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
  criterion_id uuid NOT NULL REFERENCES rubric_criteria(id),
  points numeric(6,2) NOT NULL CHECK (points >= 0),
  comment text NOT NULL DEFAULT '',
  PRIMARY KEY (grade_id, criterion_id)
);
-- Append-only history of every grade change (grade integrity).
CREATE TABLE grade_history (
  id bigserial PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  assessor_id uuid NOT NULL REFERENCES users(id),
  points numeric(8,2) NOT NULL,
  max_points numeric(8,2) NOT NULL,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  course_id uuid NOT NULL REFERENCES courses(id),
  enrollment_id uuid NOT NULL UNIQUE REFERENCES enrollments(id),
  serial text NOT NULL UNIQUE,
  verification_code text NOT NULL UNIQUE,
  data jsonb NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (user_id, course_id)
);

-- Notifications / audit / events / jobs ---------------------------------------------
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  dedupe_key text UNIQUE,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE email_outbox (  -- SANDBOX: messages are stored, never delivered externally
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  ics text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}',
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_logs(entity_type, entity_id);
CREATE INDEX audit_created_idx ON audit_logs(created_at DESC);

CREATE TABLE activity_events (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id uuid REFERENCES courses(id) ON DELETE CASCADE,
  type text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_user_course_idx ON activity_events(user_id, course_id, created_at DESC);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','dead')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  run_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_due_idx ON jobs(run_at) WHERE status = 'queued';
