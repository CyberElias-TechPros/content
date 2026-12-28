import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { requireUser } from "../../middleware/permissions";
import { batch, queryAll, queryOne } from "../../lib/db";
import { nowIso, uuid } from "../../lib/crypto";
import { awardReward } from "../rewards/engine";
import { PUBLIC_REVALIDATE } from "../../lib/httpcache";

export const learningRoutes = new Router();

learningRoutes.get("/learning/courses", async (ctx) => {
  const category = ctx.url.searchParams.get("category");
  const difficulty = ctx.url.searchParams.get("difficulty");
  const clauses = [`c.status = 'published'`];
  const params: unknown[] = [];
  if (category) { clauses.push(`cat.slug = ?`); params.push(category); }
  if (difficulty) { clauses.push(`c.difficulty = ?`); params.push(difficulty); }

  const rows = await queryAll(ctx.env,
    `SELECT c.id, c.title, c.slug, c.description, c.difficulty, c.estimated_minutes, c.access_level,
            c.cover_key, c.enrollee_count, c.completion_count, cat.name AS category_name,
            (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.status = 'published') AS lesson_count
       FROM courses c LEFT JOIN categories cat ON cat.id = c.category_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY c.position, c.enrollee_count DESC LIMIT 60`, params);
  return ok(ctx, rows, { cache: PUBLIC_REVALIDATE });
}, false);

learningRoutes.get("/learning/courses/:slug", async (ctx) => {
  const course = await queryOne<Record<string, unknown> & { id: string }>(ctx.env,
    `SELECT c.*, cat.name AS category_name FROM courses c
       LEFT JOIN categories cat ON cat.id = c.category_id
      WHERE c.slug = ? AND c.status = 'published'`, [ctx.params.slug]);
  if (!course) throw ApiError.notFound("Course not found");

  const lessons = await queryAll(ctx.env,
    `SELECT id, title, summary, content_type, position, estimated_minutes, xp_reward
       FROM lessons WHERE course_id = ? AND status = 'published' ORDER BY position`, [course.id]);

  let progress: Record<string, unknown> | null = null;
  if (ctx.user) {
    const enrolment = await queryOne<Record<string, unknown>>(ctx.env,
      `SELECT status, lessons_completed, progress_percent, last_activity_at FROM course_enrolments
        WHERE course_id = ? AND user_id = ?`, [course.id, ctx.user.id]);
    const completed = await queryAll<{ lesson_id: string }>(ctx.env,
      `SELECT lesson_id FROM lesson_progress WHERE course_id = ? AND user_id = ? AND status = 'completed'`,
      [course.id, ctx.user.id]);
    progress = { enrolment, completedLessonIds: completed.map((c) => c.lesson_id) };
  }

  return ok(ctx, { ...course, lessons, progress });
}, false);

learningRoutes.get("/learning/lessons/:id", async (ctx) => {
  const lesson = await queryOne<Record<string, unknown> & { id: string; course_id: string }>(ctx.env,
    `SELECT l.*, c.title AS course_title, c.slug AS course_slug
       FROM lessons l JOIN courses c ON c.id = l.course_id
      WHERE l.id = ? AND l.status = 'published'`, [ctx.params.id]);
  if (!lesson) throw ApiError.notFound("Lesson not found");

  let progress = null;
  if (ctx.user) {
    progress = await queryOne(ctx.env,
      `SELECT status, reading_seconds, exercise_response, completed_at FROM lesson_progress
        WHERE lesson_id = ? AND user_id = ?`, [lesson.id, ctx.user.id]);
  }
  const quizzes = await queryAll<Record<string, unknown>>(ctx.env,
    `SELECT id, question, options, position FROM lesson_quizzes WHERE lesson_id = ? ORDER BY position`, [lesson.id]);
  return ok(ctx, { ...lesson, progress, quizzes: quizzes.map((q) => ({ ...q, options: JSON.parse(String(q.options)) })) });
}, false);

learningRoutes.post("/learning/courses/:id/enrol", async (ctx) => {
  const user = requireUser(ctx);
  const course = await queryOne<{ id: string; status: string }>(ctx.env,
    `SELECT id, status FROM courses WHERE id = ? AND status = 'published'`, [ctx.params.id]);
  if (!course) throw ApiError.notFound("Course not found");

  const existing = await queryOne<{ id: string }>(ctx.env,
    `SELECT id FROM course_enrolments WHERE course_id = ? AND user_id = ?`, [course.id, user.id]);
  if (existing) return ok(ctx, { enrolled: true, alreadyEnrolled: true });

  const now = nowIso();
  await batch(ctx.env, [
    { sql: `INSERT INTO course_enrolments (id, course_id, user_id, started_at, last_activity_at) VALUES (?, ?, ?, ?, ?)`,
      params: [uuid(), course.id, user.id, now, now] },
    { sql: `UPDATE courses SET enrollee_count = enrollee_count + 1 WHERE id = ?`, params: [course.id] },
  ]);
  return ok(ctx, { enrolled: true }, { status: 201 });
});

/** Lesson progress. XP is awarded ONLY on first completion, with an idempotency key. */
learningRoutes.put("/learning/lessons/:id/progress", async (ctx) => {
  const user = requireUser(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as {
    status?: "in_progress" | "completed"; readingSeconds?: number; exerciseResponse?: string;
  };
  const lesson = await queryOne<{ id: string; course_id: string; xp_reward: number; lesson_count: number }>(ctx.env,
    `SELECT l.id, l.course_id, l.xp_reward,
            (SELECT COUNT(*) FROM lessons x WHERE x.course_id = l.course_id AND x.status = 'published') AS lesson_count
       FROM lessons l WHERE l.id = ? AND l.status = 'published'`, [ctx.params.id]);
  if (!lesson) throw ApiError.notFound("Lesson not found");

  const completion = await queryOne<{ status: string }>(ctx.env,
    `SELECT status FROM lesson_progress WHERE lesson_id = ? AND user_id = ?`, [lesson.id, user.id]);
  const alreadyCompleted = completion?.status === "completed";
  const now = nowIso();
  const newStatus = body.status === "completed" ? "completed" : "in_progress";

  if (newStatus === "completed" && !alreadyCompleted) {
    await batch(ctx.env, [
      {
        sql: `INSERT INTO lesson_progress (id, lesson_id, user_id, course_id, status, reading_seconds, exercise_response, completed_at, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?)
              ON CONFLICT(lesson_id, user_id) DO UPDATE SET status = 'completed', completed_at = excluded.completed_at,
                reading_seconds = excluded.reading_seconds, exercise_response = excluded.exercise_response, updated_at = excluded.updated_at`,
        params: [uuid(), lesson.id, user.id, lesson.course_id, body.readingSeconds ?? 0, body.exerciseResponse ?? null, now, now, now],
      },
      {
        sql: `UPDATE course_enrolments SET lessons_completed = lessons_completed + 1, last_activity_at = ?,
                progress_percent = MIN(100, CAST(((lessons_completed + 1) * 100) / ? AS INTEGER))
              WHERE course_id = ? AND user_id = ?`,
        params: [now, lesson.lesson_count, lesson.course_id, user.id],
      },
      {
        sql: `INSERT INTO mission_progress (id, mission_id, user_id, progress_count, updated_at)
              SELECT ?, m.id, ?, 1, ? FROM missions m
               WHERE m.status = 'active' AND m.action_type = 'complete_lesson' AND m.ends_at > ?
              ON CONFLICT(mission_id, user_id) DO UPDATE SET progress_count = progress_count + 1, updated_at = excluded.updated_at`,
        params: [uuid(), user.id, now, now],
      },
    ]);

    const reward = await awardReward(ctx, {
      userId: user.id, action: "lessonCompleted", sourceType: "lesson", sourceId: lesson.id,
      idempotencyKey: `lesson-complete:${lesson.id}:${user.id}`,
    });

    // Course completion is derived, not stored as a flag the client controls.
    const enrolment = await queryOne<{ lessons_completed: number; progress_percent: number }>(ctx.env,
      `SELECT lessons_completed, progress_percent FROM course_enrolments WHERE course_id = ? AND user_id = ?`,
      [lesson.course_id, user.id]);
    let courseCompleted = false;
    if (enrolment && enrolment.lessons_completed >= lesson.lesson_count) {
      await batch(ctx.env, [
        { sql: `UPDATE course_enrolments SET status = 'completed', completed_at = ?, progress_percent = 100 WHERE course_id = ? AND user_id = ?`,
          params: [now, lesson.course_id, user.id] },
        { sql: `UPDATE courses SET completion_count = completion_count + 1 WHERE id = ?`, params: [lesson.course_id] },
      ]);
      courseCompleted = true;
    }
    return ok(ctx, { status: "completed", reward, courseCompleted });
  }

  await batch(ctx.env, [
    {
      sql: `INSERT INTO lesson_progress (id, lesson_id, user_id, course_id, status, reading_seconds, exercise_response, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(lesson_id, user_id) DO UPDATE SET status = excluded.status,
              reading_seconds = MAX(reading_seconds, excluded.reading_seconds),
              exercise_response = COALESCE(excluded.exercise_response, exercise_response), updated_at = excluded.updated_at`,
      params: [uuid(), lesson.id, user.id, lesson.course_id, newStatus, body.readingSeconds ?? 0, body.exerciseResponse ?? null, now],
    },
    { sql: `UPDATE course_enrolments SET last_activity_at = ? WHERE course_id = ? AND user_id = ?`, params: [now, lesson.course_id, user.id] },
    // Auto-enrol on first interaction so progress is never orphaned.
    {
      sql: `INSERT OR IGNORE INTO course_enrolments (id, course_id, user_id, started_at, last_activity_at) VALUES (?, ?, ?, ?, ?)`,
      params: [uuid(), lesson.course_id, user.id, now, now],
    },
  ]);
  return ok(ctx, { status: newStatus, alreadyCompleted });
});

learningRoutes.get("/learning/my-progress", async (ctx) => {
  const user = requireUser(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT ce.course_id, c.title, c.slug, ce.status, ce.lessons_completed, ce.progress_percent, ce.last_activity_at
       FROM course_enrolments ce JOIN courses c ON c.id = ce.course_id
      WHERE ce.user_id = ? ORDER BY ce.last_activity_at DESC LIMIT 50`, [user.id]);
  return ok(ctx, rows);
});
