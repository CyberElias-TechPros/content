import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Avatar, Box, Button, Card, Chip, Skeleton, Stack, Typography } from "@mui/material";
import { api } from "../lib/api";
import PageHeader from "../components/PageHeader";

interface NotificationItem {
  id: string; type: string; title: string; body: string | null; action_url: string | null;
  read_at: string | null; created_at: string; actor_username: string | null;
  actor_name: string | null; actor_avatar: string | null;
}

const ICONS: Record<string, string> = {
  achievement: "★", mission: "◎", moderation: "!", system: "i",
  reaction: "♥", comment: "💬", reply: "↩", follow: "＋", mention: "@",
};

export default function Notifications() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api.notifications() as Promise<{ items: NotificationItem[]; unreadCount: number }>,
  });

  const markAll = useMutation({
    mutationFn: () => api.markAllRead() as Promise<unknown>,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const markOne = useMutation({
    mutationFn: (id: string) => api.markRead(id) as Promise<unknown>,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  return (
    <Box sx={{ maxWidth: 720, mx: "auto" }}>
      <PageHeader
        title="Notifications"
        subtitle={data?.unreadCount ? `${data.unreadCount} unread` : "You're all caught up."}
        action={<Button size="small" onClick={() => markAll.mutate()} disabled={!data?.unreadCount || markAll.isPending}>Mark all read</Button>}
      />

      {isLoading && <Stack spacing={1.5}>{[1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={76} />)}</Stack>}

      {!isLoading && (data?.items.length ?? 0) === 0 && (
        <Card sx={{ p: 4, textAlign: "center" }}>
          <Typography sx={{ fontWeight: 700, mb: 1 }}>Nothing yet</Typography>
          <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
            Achievements, replies and moderation decisions will show up here.
          </Typography>
        </Card>
      )}

      <Stack spacing={1.2}>
        {(data?.items ?? []).map((n) => (
          <Card
            key={n.id}
            onClick={() => {
              if (!n.read_at) markOne.mutate(n.id);
              if (n.action_url) navigate(n.action_url);
            }}
            sx={{
              p: 2, cursor: n.action_url ? "pointer" : "default",
              bgcolor: n.read_at ? "background.paper" : "rgba(91,75,219,0.04)",
              borderLeft: n.read_at ? "none" : "3px solid", borderLeftColor: "primary.main",
            }}
          >
            <Stack direction="row" spacing={1.5} alignItems="flex-start">
              {n.actor_username ? (
                <Avatar sx={{ width: 34, height: 34, bgcolor: "primary.main", fontSize: 14, fontWeight: 700 }}>
                  {(n.actor_name ?? n.actor_username).slice(0, 1).toUpperCase()}
                </Avatar>
              ) : (
                <Box sx={{ width: 34, height: 34, borderRadius: "50%", bgcolor: "rgba(91,75,219,0.1)",
                  display: "grid", placeItems: "center", color: "primary.main", fontWeight: 800, flexShrink: 0 }}>
                  {ICONS[n.type] ?? "•"}
                </Box>
              )}
              <Box sx={{ flex: 1 }}>
                <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>{n.title}</Typography>
                {n.body && <Typography sx={{ fontSize: 13.5, color: "text.secondary", mt: 0.3 }}>{n.body}</Typography>}
                <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>
                  {new Date(n.created_at).toLocaleString()}
                </Typography>
              </Box>
              {!n.read_at && <Chip size="small" label="New" color="primary" sx={{ height: 20, fontSize: 10 }} />}
            </Stack>
          </Card>
        ))}
      </Stack>
    </Box>
  );
}
