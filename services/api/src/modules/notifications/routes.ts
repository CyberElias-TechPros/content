import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { requireUser } from "../../middleware/permissions";
import { execute, queryAll, queryOne } from "../../lib/db";
import { nowIso } from "../../lib/crypto";

export const notificationRoutes = new Router();

notificationRoutes.get("/notifications", async (ctx) => {
  const user = requireUser(ctx);
  const unreadOnly = ctx.url.searchParams.get("unread") === "true";
  const rows = await queryAll(ctx.env,
    `SELECT n.id, n.type, n.title, n.body, n.action_url, n.read_at, n.created_at,
            u.username AS actor_username, p.display_name AS actor_name, p.avatar_key AS actor_avatar
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_id
       LEFT JOIN profiles p ON p.user_id = n.actor_id
      WHERE n.user_id = ? ${unreadOnly ? "AND n.read_at IS NULL" : ""}
      ORDER BY n.created_at DESC LIMIT 50`, [user.id]);
  const unread = await queryOne<{ c: number }>(ctx.env,
    `SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL`, [user.id]);
  return ok(ctx, { items: rows, unreadCount: unread?.c ?? 0 });
});

notificationRoutes.patch("/notifications/:id/read", async (ctx) => {
  const user = requireUser(ctx);
  await execute(ctx.env, `UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL`,
    [nowIso(), ctx.params.id, user.id]);
  return ok(ctx, { read: true });
});

notificationRoutes.post("/notifications/read-all", async (ctx) => {
  const user = requireUser(ctx);
  await execute(ctx.env, `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`, [nowIso(), user.id]);
  return ok(ctx, { read: true });
});
