import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { parseBody } from "../../lib/validate";
import { createProjectSchema } from "@createsphere/validation";
import { requireUser } from "../../middleware/permissions";
import { batch, parseJson, queryAll, queryOne } from "../../lib/db";
import { nowIso, uuid } from "../../lib/crypto";
import { awardReward } from "../rewards/engine";

export const studioRoutes = new Router();

studioRoutes.get("/studio/workflows", async (ctx) => {
  const rows = await queryAll<Record<string, unknown> & { id: string }>(ctx.env,
    `SELECT id, title, slug, description, category, output_type, access_level, estimated_minutes, position
       FROM workflow_definitions WHERE status = 'published' ORDER BY position`);
  const stepCounts = await queryAll<{ workflow_id: string; c: number }>(ctx.env,
    `SELECT workflow_id, COUNT(*) AS c FROM workflow_steps GROUP BY workflow_id`);
  const counts = new Map(stepCounts.map((r) => [r.workflow_id, r.c]));
  return ok(ctx, rows.map((r) => ({ ...r, stepCount: counts.get(r.id) ?? 0 })));
}, false);

studioRoutes.get("/studio/workflows/:slug", async (ctx) => {
  const workflow = await queryOne<Record<string, unknown> & { id: string }>(ctx.env,
    `SELECT id, title, slug, description, category, output_type, access_level, estimated_minutes, version
       FROM workflow_definitions WHERE slug = ? AND status = 'published'`, [ctx.params.slug]);
  if (!workflow) throw ApiError.notFound("Workflow not found");
  const steps = await queryAll<Record<string, unknown>>(ctx.env,
    `SELECT step_key, title, instructions, prompt_template, input_fields, output_field, position, xp_reward, is_optional
       FROM workflow_steps WHERE workflow_id = ? ORDER BY position`, [workflow.id]);
  return ok(ctx, {
    ...workflow,
    steps: steps.map((s) => ({ ...s, input_fields: parseJson<unknown[]>(s.input_fields, []) })),
  });
}, false);

studioRoutes.get("/studio/projects", async (ctx) => {
  const user = requireUser(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT sp.id, sp.title, sp.status, sp.progress_percent, sp.created_at, sp.updated_at,
            wd.title AS workflow_title, wd.slug AS workflow_slug, wd.output_type
       FROM studio_projects sp JOIN workflow_definitions wd ON wd.id = sp.workflow_definition_id
      WHERE sp.user_id = ? AND sp.status <> 'archived'
      ORDER BY sp.updated_at DESC LIMIT 50`, [user.id]);
  return ok(ctx, rows);
});

studioRoutes.get("/studio/projects/:id", async (ctx) => {
  const user = requireUser(ctx);
  const project = await queryOne<Record<string, unknown> & { workflow_definition_id: string; answers: string }>(ctx.env,
    `SELECT sp.*, wd.title AS workflow_title, wd.slug AS workflow_slug FROM studio_projects sp
       JOIN workflow_definitions wd ON wd.id = sp.workflow_definition_id
      WHERE sp.id = ? AND sp.user_id = ?`, [ctx.params.id, user.id]);
  if (!project) throw ApiError.notFound("Project not found");

  const steps = await queryAll<Record<string, unknown>>(ctx.env,
    `SELECT step_key, title, instructions, prompt_template, input_fields, output_field, position, is_optional
       FROM workflow_steps WHERE workflow_id = ? ORDER BY position`, [project.workflow_definition_id]);
  const stepState = await queryAll<{ step_key: string; status: string; response: string; completed_at: string | null }>(ctx.env,
    `SELECT step_key, status, response, completed_at FROM studio_project_steps WHERE project_id = ?`, [project.id]);
  const stateMap = new Map(stepState.map((s) => [s.step_key, s]));

  return ok(ctx, {
    ...project,
    answers: parseJson<Record<string, unknown>>(project.answers, {}),
    steps: steps.map((s) => {
      const state = stateMap.get(String(s.step_key));
      return {
        ...s,
        input_fields: parseJson<unknown[]>(s.input_fields, []),
        state: state ? { status: state.status, response: parseJson<Record<string, unknown>>(state.response, {}), completedAt: state.completed_at } : { status: "not_started", response: {}, completedAt: null },
      };
    }),
  });
});

studioRoutes.post("/studio/projects", async (ctx) => {
  const user = requireUser(ctx);
  const input = await parseBody(ctx.req, createProjectSchema);
  const workflow = await queryOne<{ id: string; title: string; version: number; access_level: string }>(ctx.env,
    `SELECT id, title, version, access_level FROM workflow_definitions WHERE slug = ? AND status = 'published'`,
    [input.workflowSlug]);
  if (!workflow) throw ApiError.notFound("Workflow not found");

  if (workflow.access_level === "premium") {
    const plan = await queryOne<{ code: string }>(ctx.env,
      `SELECT p.code FROM subscriptions s JOIN plans p ON p.id = s.plan_id
        WHERE s.user_id = ? AND s.status = 'active' AND s.current_period_end > ?`, [user.id, nowIso()]);
    if (plan?.code !== "premium") throw new ApiError("FEATURE_DISABLED", "This workflow requires Premium");
  }

  const id = uuid();
  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO studio_projects (id, user_id, workflow_definition_id, workflow_version, title, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`,
      params: [id, user.id, workflow.id, workflow.version, input.title?.trim() || `My ${workflow.title}`, now, now],
    },
    {
      sql: `INSERT INTO studio_project_steps (id, project_id, step_key, status)
            SELECT lower(hex(randomblob(16))), ?, step_key, 'not_started'
              FROM workflow_steps WHERE workflow_id = ?`,
      params: [id, workflow.id],
    },
  ]);
  return ok(ctx, { id }, { status: 201 });
});

/** Step completion. Saves the member's own work; awards small XP once per step. */
studioRoutes.post("/studio/projects/:id/steps/:stepKey/complete", async (ctx) => {
  const user = requireUser(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as Record<string, unknown>;

  const project = await queryOne<{ id: string; workflow_definition_id: string; status: string }>(ctx.env,
    `SELECT id, workflow_definition_id, status FROM studio_projects WHERE id = ? AND user_id = ?`,
    [ctx.params.id, user.id]);
  if (!project) throw ApiError.notFound("Project not found");

  const step = await queryOne<{ step_key: string; xp_reward: number; is_optional: number; input_fields: string }>(ctx.env,
    `SELECT step_key, xp_reward, is_optional, input_fields FROM workflow_steps
      WHERE workflow_id = ? AND step_key = ?`, [project.workflow_definition_id, ctx.params.stepKey]);
  if (!step) throw ApiError.notFound("Workflow step not found");

  // Basic required-field enforcement so a "completed" step is genuinely completed.
  const fields = parseJson<{ key: string; required?: boolean }[]>(step.input_fields, []);
  const responses = body.responses && typeof body.responses === "object"
    ? (body.responses as Record<string, unknown>)
    : Object.fromEntries(Object.entries(body).filter(([k]) => !["responses", "skipped"].includes(k)));
  const missing = fields.filter((f) => f.required && !String(responses[f.key] ?? "").trim()).map((f) => f.key);
  const skipping = body.skipped === true || Object.keys(responses).length === 0;
  if (missing.length > 0 && !(skipping && step.is_optional === 1)) {
    throw ApiError.validation("Please complete the required fields first", { missing });
  }

  const now = nowIso();
  const totalSteps = await queryOne<{ c: number }>(ctx.env,
    `SELECT COUNT(*) AS c FROM workflow_steps WHERE workflow_id = ?`, [project.workflow_definition_id]);
  const newStatus = skipping && step.is_optional === 1 ? "skipped" : "completed";

  await batch(ctx.env, [
    {
      sql: `INSERT INTO studio_project_steps (id, project_id, step_key, status, response, completed_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_id, step_key) DO UPDATE SET status = excluded.status, response = excluded.response,
              completed_at = excluded.completed_at, updated_at = excluded.updated_at`,
      params: [uuid(), project.id, step.step_key, newStatus, JSON.stringify(responses), now, now],
    },
    {
      sql: `UPDATE studio_projects SET
              answers = json_set(answers, '$.' || ?, json(?)), status = CASE WHEN status = 'draft' THEN 'in_progress' ELSE status END,
              progress_percent = MIN(100, CAST(((SELECT COUNT(*) FROM studio_project_steps
                WHERE project_id = ? AND status IN ('completed','skipped')) * 100) / ? AS INTEGER)),
              updated_at = ?
            WHERE id = ?`,
      params: [step.step_key, JSON.stringify(responses), project.id, Math.max(1, totalSteps?.c ?? 1), now, project.id],
    },
  ]);

  let reward = null;
  if (newStatus === "completed") {
    reward = await awardReward(ctx, {
      userId: user.id, action: "workflowStepCompleted", sourceType: "studio_step", sourceId: `${project.id}:${step.step_key}`,
      idempotencyKey: `step:${project.id}:${step.step_key}`,
    });
  }

  const done = await queryOne<{ completed: number; total: number }>(ctx.env,
    `SELECT SUM(CASE WHEN status IN ('completed','skipped') THEN 1 ELSE 0 END) AS completed,
            COUNT(*) AS total FROM studio_project_steps WHERE project_id = ?`, [project.id]);
  let projectCompleted = false;
  if (done && done.total > 0 && done.completed >= done.total) {
    await ctx.env.DB.prepare(`UPDATE studio_projects SET status = 'completed', completed_at = ?, progress_percent = 100 WHERE id = ? AND status <> 'completed'`)
      .bind(now, project.id).run();
    projectCompleted = true;
    const completion = await awardReward(ctx, {
      userId: user.id, action: "workflowCompleted", sourceType: "studio_project", sourceId: project.id,
      idempotencyKey: `workflow-complete:${project.id}`,
    });
    return ok(ctx, { stepStatus: newStatus, reward, projectCompleted, completion });
  }

  return ok(ctx, { stepStatus: newStatus, reward, projectCompleted });
});

studioRoutes.post("/studio/projects/:id/share", async (ctx) => {
  const user = requireUser(ctx);
  const project = await queryOne<{ id: string; title: string; answers: string; status: string }>(ctx.env,
    `SELECT id, title, answers, status FROM studio_projects WHERE id = ? AND user_id = ?`, [ctx.params.id, user.id]);
  if (!project) throw ApiError.notFound("Project not found");
  if (project.status !== "completed") throw ApiError.validation("Finish the workflow before sharing it");

  const body = (await ctx.req.json().catch(() => ({}))) as { communityId?: string };
  if (!body.communityId) throw ApiError.validation("Choose a community to share to");
  const { requireCommunityAccess } = await import("../../middleware/permissions.js");
  const access = await requireCommunityAccess(ctx, body.communityId);
  if (!access.role) throw ApiError.forbidden("Join this community before sharing");

  const postId = uuid();
  const now = nowIso();
  const answers = parseJson<Record<string, unknown>>(project.answers, {});
  const bodyText = Object.entries(answers)
    .map(([k, v]) => `**${k.replace(/_/g, " ")}**\n${typeof v === "string" ? v : JSON.stringify(v, null, 2)}`)
    .join("\n\n");

  await batch(ctx.env, [
    {
      sql: `INSERT INTO posts (id, author_id, community_id, post_type, title, body, status, created_at, updated_at)
            VALUES (?, ?, ?, 'showcase', ?, ?, 'published', ?, ?)`,
      params: [postId, user.id, body.communityId, project.title, bodyText.slice(0, 20000), now, now],
    },
    { sql: `UPDATE studio_projects SET status = 'shared', shared_post_id = ?, updated_at = ? WHERE id = ?`,
      params: [postId, now, project.id] },
    { sql: `UPDATE communities SET post_count = post_count + 1 WHERE id = ?`, params: [body.communityId] },
  ]);
  return ok(ctx, { sharedPostId: postId });
});
