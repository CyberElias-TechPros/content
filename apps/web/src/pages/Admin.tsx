import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Divider, Grid, MenuItem, Skeleton, Stack,
  Tab, Tabs, TextField, Typography,
} from "@mui/material";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import PageHeader from "../components/PageHeader";

interface Report {
  id: string; target_type: string; target_id: string; reason: string; details: string | null;
  status: string; priority: number; created_at: string;
  reporter_username: string; target_owner_username: string | null;
}
interface PendingCommunity { id: string; name: string; slug: string; description: string; visibility: string; owner_username: string }
interface PendingPost {
  id: string; title: string | null; body: string; created_at: string;
  author_id: string; username: string;
  community_id: string; community_name: string; community_slug: string;
}
interface FlagRow { key: string; enabled: boolean; description: string | null; rolloutPercent: number }
interface Diagnostics {
  database: { statements: number; reads: number; writes: number; batches: number; uptimeSeconds: number; note: string };
  environment: string;
  storageCeilingBytes: number;
  memberCeilingBytes: number;
}
interface PendingResource { id: string; title: string; description: string; resource_type: string; author_username: string }
interface Overview {
  northStar: { label: string; value: number; weekStart: string };
  members: number; newThisWeek: number;
  content: { posts: number; comments: number; resources: number };
  learning: { lessonsCompleted: number };
  studio: { projectsCompleted: number };
  games: { results: number };
  moderation: { openReports: number };
  funnel: { stage: string; count: number }[];
}

export default function Admin() {
  const { me } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("reports");
  const [reason, setReason] = useState("");
  const [action, setAction] = useState("remove_content");

  const isAdmin = me?.role === "admin";

  // The queue that previously had no door: posts enter pending_review and nobody could clear them.
  const { data: pendingPosts, isLoading: postsLoading } = useQuery({
    queryKey: ["admin", "pending-posts"],
    queryFn: () => api.pendingPosts() as Promise<PendingPost[]>,
    enabled: !!me,
  });

  const { data: diagnostics } = useQuery({
    queryKey: ["admin", "diagnostics"],
    queryFn: () => api.adminDiagnostics() as Promise<Diagnostics>,
    enabled: isAdmin,
  });

  const { data: flags } = useQuery({
    queryKey: ["admin", "flags"],
    queryFn: () => api.adminFlags() as Promise<FlagRow[]>,
    enabled: isAdmin,
  });

  const reviewPost = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "approve" | "reject" }) =>
      api.reviewPost(id, { decision }),
    onSuccess: (_d, vars) => {
      notify(vars.decision === "approve" ? "Post published" : "Post rejected", "success");
      void queryClient.invalidateQueries({ queryKey: ["admin", "pending-posts"] });
    },
    onError: (err: unknown) => notify(errorMessage(err), "error"),
  });

  const toggleFlag = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) => api.setFlag(key, enabled),
    onSuccess: () => {
      notify("Flag updated", "success");
      void queryClient.invalidateQueries({ queryKey: ["admin", "flags"] });
    },
    onError: (err: unknown) => notify(errorMessage(err), "error"),
  });

  const { data: overview } = useQuery({
    queryKey: ["admin", "overview"],
    queryFn: () => api.analyticsOverview() as Promise<Overview>,
    enabled: isAdmin,
  });
  const { data: reports, isLoading: reportsLoading } = useQuery({
    queryKey: ["admin", "reports"],
    queryFn: () => api.moderationReports("open") as Promise<Report[]>,
  });
  const { data: pendingCommunities } = useQuery({
    queryKey: ["admin", "communities"],
    queryFn: () => api.pendingCommunities() as Promise<PendingCommunity[]>,
    enabled: isAdmin,
  });
  const { data: pendingResources } = useQuery({
    queryKey: ["admin", "resources"],
    queryFn: () => api.pendingResources() as Promise<PendingResource[]>,
  });
  const { data: modLog } = useQuery({
    queryKey: ["admin", "log"],
    queryFn: () => api.moderationLog() as Promise<{ id: string; action: string; target_type: string; reason: string; created_at: string; moderator_username: string | null }[]>,
  });

  const act = useMutation({
    mutationFn: (reportId: string) => api.moderationAction(reportId, { action, reason: reason || "Guidelines violation" }) as Promise<unknown>,
    onSuccess: () => {
      notify("Moderation action recorded", "success");
      setReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const reviewCommunity = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: string }) =>
      api.reviewCommunity(id, { decision }) as Promise<unknown>,
    onSuccess: () => {
      notify("Community reviewed", "success");
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const reviewResource = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: string }) =>
      api.reviewResource(id, { decision }) as Promise<unknown>,
    onSuccess: () => {
      notify("Resource reviewed", "success");
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  return (
    <Box>
      <PageHeader
        title="Trust & Safety"
        subtitle="Reports, approvals and platform health. Every action is audited."
      />

      <Tabs value={tab} onChange={(_, v) => setTab(v as string)} sx={{ mb: 2, minHeight: 36 }} variant="scrollable">
        <Tab value="reports" label={`Reports (${reports?.length ?? 0})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
        <Tab value="posts" label={`Posts (${pendingPosts?.length ?? 0})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
        <Tab value="communities" label={`Communities (${pendingCommunities?.length ?? 0})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
        <Tab value="resources" label={`Resources (${pendingResources?.length ?? 0})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
        {isAdmin && <Tab value="analytics" label="Analytics" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />}
        {isAdmin && <Tab value="flags" label="Feature flags" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />}
        <Tab value="audit" label="Audit log" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
      </Tabs>

      {tab === "reports" && (
        <>
          <Card sx={{ p: 2, mb: 2 }}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
              <TextField select size="small" label="Action" value={action} onChange={(e) => setAction(e.target.value)} sx={{ minWidth: 180 }}>
                <MenuItem value="remove_content">Remove content</MenuItem>
                <MenuItem value="warn">Warn author</MenuItem>
                <MenuItem value="mute">Mute author</MenuItem>
                <MenuItem value="suspend">Suspend account</MenuItem>
                <MenuItem value="ban">Ban account</MenuItem>
                <MenuItem value="dismiss">Dismiss report</MenuItem>
                <MenuItem value="escalate">Escalate</MenuItem>
              </TextField>
              <TextField size="small" label="Reason (audited)" value={reason} onChange={(e) => setReason(e.target.value)} sx={{ flex: 1 }} />
              <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>Applied to every action below.</Typography>
            </Stack>
          </Card>

          {reportsLoading && <Skeleton variant="rounded" height={160} />}
          {!reportsLoading && (reports?.length ?? 0) === 0 && (
            <Card sx={{ p: 4, textAlign: "center" }}>
              <Typography sx={{ fontWeight: 700 }}>Queue is empty</Typography>
              <Typography sx={{ fontSize: 14, color: "text.secondary" }}>No open reports. Good sign.</Typography>
            </Card>
          )}
          <Stack spacing={1.5}>
            {(reports ?? []).map((r) => (
              <Card key={r.id} sx={{ p: 2 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Chip size="small" label={r.target_type} sx={{ height: 22, fontSize: 11 }} />
                      <Chip size="small" label={r.reason} color="error" variant="outlined" sx={{ height: 22, fontSize: 11 }} />
                      {r.priority > 1 && <Chip size="small" label="High priority" color="warning" sx={{ height: 22, fontSize: 11 }} />}
                    </Stack>
                    <Typography sx={{ fontSize: 13.5, mt: 0.75 }}>
                      Reported by <strong>{r.reporter_username}</strong>
                      {r.target_owner_username ? <> · author <strong>{r.target_owner_username}</strong></> : null}
                    </Typography>
                    {r.details && <Typography sx={{ fontSize: 13, color: "text.secondary", mt: 0.5 }}>{r.details}</Typography>}
                  </Box>
                  <Button size="small" variant="contained" color="error" onClick={() => act.mutate(r.id)} disabled={act.isPending}>
                    {act.isPending ? <CircularProgress size={16} color="inherit" /> : "Apply"}
                  </Button>
                </Stack>
              </Card>
            ))}
          </Stack>
        </>
      )}

      {tab === "communities" && (
        <Stack spacing={1.5}>
          {(pendingCommunities?.length ?? 0) === 0 && (
            <Card sx={{ p: 4, textAlign: "center" }}><Typography sx={{ fontWeight: 700 }}>No pending communities</Typography></Card>
          )}
          {(pendingCommunities ?? []).map((c) => (
            <Card key={c.id} sx={{ p: 2 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Box>
                  <Typography sx={{ fontWeight: 700 }}>{c.name}</Typography>
                  <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{c.description}</Typography>
                  <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>
                    /{c.slug} · {c.visibility} · owner {c.owner_username}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="contained" color="success" onClick={() => reviewCommunity.mutate({ id: c.id, decision: "approve" })}>Approve</Button>
                  <Button size="small" color="error" onClick={() => reviewCommunity.mutate({ id: c.id, decision: "reject" })}>Reject</Button>
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}

      {tab === "resources" && (
        <Stack spacing={1.5}>
          {(pendingResources?.length ?? 0) === 0 && (
            <Card sx={{ p: 4, textAlign: "center" }}><Typography sx={{ fontWeight: 700 }}>No pending resources</Typography></Card>
          )}
          {(pendingResources ?? []).map((r) => (
            <Card key={r.id} sx={{ p: 2 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Box>
                  <Typography sx={{ fontWeight: 700 }}>{r.title}</Typography>
                  <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{r.description}</Typography>
                  <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>{r.resource_type} · {r.author_username}</Typography>
                </Box>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="contained" color="success" onClick={() => reviewResource.mutate({ id: r.id, decision: "approve" })}>Publish</Button>
                  <Button size="small" color="error" onClick={() => reviewResource.mutate({ id: r.id, decision: "reject" })}>Reject</Button>
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}

      {tab === "analytics" && isAdmin && (
        <Box>
          {!overview && <Skeleton variant="rounded" height={240} />}
          {overview && (
            <>
              <Alert severity="info" sx={{ mb: 2, borderRadius: 2 }}>
                North Star metric: <strong>{overview.northStar.label}</strong> — currently{" "}
                <strong>{overview.northStar.value}</strong> for the week starting {overview.northStar.weekStart}.
                This counts members who did something meaningful, not app opens.
              </Alert>
              <Grid container spacing={2} sx={{ mb: 2 }}>
                {[
                  { label: "Total members", value: overview.members },
                  { label: "New this week", value: overview.newThisWeek },
                  { label: "Posts", value: overview.content.posts },
                  { label: "Lessons completed", value: overview.learning.lessonsCompleted },
                  { label: "Studio projects", value: overview.studio.projectsCompleted },
                  { label: "Game results", value: overview.games.results },
                  { label: "Open reports", value: overview.moderation.openReports },
                ].map((m) => (
                  <Grid item xs={6} sm={4} md={3} key={m.label}>
                    <Card sx={{ p: 2 }}>
                      <Typography sx={{ fontSize: 11, fontWeight: 800, color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.5 }}>{m.label}</Typography>
                      <Typography sx={{ fontSize: 26, fontWeight: 800 }}>{m.value}</Typography>
                    </Card>
                  </Grid>
                ))}
              </Grid>
              <Card sx={{ p: 2.5 }}>
                <Typography sx={{ fontWeight: 800, mb: 2 }}>Activation funnel</Typography>
                <Stack spacing={1.2}>
                  {overview.funnel.map((f) => {
                    const top = overview.funnel[0]?.count || 1;
                    return (
                      <Box key={f.stage}>
                        <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.4 }}>
                          <Typography sx={{ fontSize: 13, fontWeight: 600, textTransform: "capitalize" }}>{f.stage.replace(/_/g, " ")}</Typography>
                          <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{f.count}</Typography>
                        </Stack>
                        <Box sx={{ height: 6, borderRadius: 99, bgcolor: "#eceef4", overflow: "hidden" }}>
                          <Box sx={{ height: "100%", width: `${(f.count / top) * 100}%`, bgcolor: "primary.main" }} />
                        </Box>
                      </Box>
                    );
                  })}
                </Stack>
              </Card>
            </>
          )}
        </Box>
      )}

      {tab === "posts" && (
        <>
          <Alert severity="info" sx={{ mb: 2 }}>
            New and low-trust authors land here instead of the feed. Approving publishes immediately; rejecting
            keeps the text for an appeal and records the reason in the audit log.
          </Alert>
          {postsLoading && <Skeleton variant="rounded" height={160} />}
          {!postsLoading && (pendingPosts?.length ?? 0) === 0 && (
            <Card sx={{ p: 4, textAlign: "center" }}>
              <Typography sx={{ fontWeight: 700 }}>Nothing waiting</Typography>
              <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
                No posts are held for review. Contributions from new members will appear here.
              </Typography>
            </Card>
          )}
          <Stack spacing={2}>
            {(pendingPosts ?? []).map((post) => (
              <Card key={post.id} sx={{ p: 2.5 }}>
                <Stack spacing={1.5}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                    <Chip size="small" label={post.community_name} />
                    <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                      @{post.username} · {new Date(post.created_at).toLocaleString()}
                    </Typography>
                  </Stack>
                  {post.title && <Typography sx={{ fontWeight: 700 }}>{post.title}</Typography>}
                  <Typography sx={{ fontSize: 14.5, whiteSpace: "pre-wrap" }}>{post.body}</Typography>
                  <Stack direction="row" spacing={1.5}>
                    <Button
                      variant="contained" size="small"
                      disabled={reviewPost.isPending}
                      onClick={() => reviewPost.mutate({ id: post.id, decision: "approve" })}
                    >
                      Publish
                    </Button>
                    <Button
                      size="small" color="error"
                      disabled={reviewPost.isPending}
                      onClick={() => reviewPost.mutate({ id: post.id, decision: "reject" })}
                    >
                      Reject
                    </Button>
                  </Stack>
                </Stack>
              </Card>
            ))}
          </Stack>
        </>
      )}

      {tab === "flags" && isAdmin && (
        <>
          {diagnostics && (
            <Card sx={{ p: 2.5, mb: 2 }}>
              <Typography sx={{ fontWeight: 700, mb: 0.5 }}>Database activity</Typography>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary", mb: 1.5 }}>
                {diagnostics.database.note} Uptime {Math.round(diagnostics.database.uptimeSeconds / 60)} min.
              </Typography>
              <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                <Chip size="small" label={`${diagnostics.database.statements} statements`} />
                <Chip size="small" label={`${diagnostics.database.reads} reads`} />
                <Chip size="small" label={`${diagnostics.database.writes} writes`} color="warning" variant="outlined" />
                <Chip size="small" label={`${diagnostics.database.batches} batches`} />
                <Chip size="small" label={diagnostics.environment} variant="outlined" />
              </Stack>
              <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1.5 }}>
                Writes are the binding quota (100,000/day). A published post costs 12; browsing costs none.
              </Typography>
            </Card>
          )}
          <Alert severity="warning" sx={{ mb: 2 }}>
            Flags take effect within a minute across all running instances — the cache on this instance is cleared
            immediately. Every change is audited with the actor and the previous value.
          </Alert>
          <Stack spacing={2}>
            {(flags ?? []).map((flag) => (
              <Card key={flag.key} sx={{ p: 2 }}>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "center" }}>
                  <Box sx={{ flex: 1 }}>
                    <Typography sx={{ fontWeight: 700, fontFamily: "monospace", fontSize: 13.5 }}>{flag.key}</Typography>
                    <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                      {flag.description ?? "No description. Adding one is a migration, not a code change."}
                    </Typography>
                  </Box>
                  <Chip
                    label={flag.enabled ? "on" : "off"}
                    color={flag.enabled ? "success" : "default"}
                    size="small"
                    sx={{ minWidth: 56 }}
                  />
                  <Button
                    size="small"
                    variant={flag.enabled ? "outlined" : "contained"}
                    disabled={toggleFlag.isPending}
                    onClick={() => toggleFlag.mutate({ key: flag.key, enabled: !flag.enabled })}
                  >
                    Turn {flag.enabled ? "off" : "on"}
                  </Button>
                </Stack>
              </Card>
            ))}
          </Stack>
        </>
      )}

      {tab === "audit" && (
        <Card sx={{ p: 2.5 }}>
          <Typography sx={{ fontWeight: 800, mb: 2 }}>Recent moderation actions</Typography>
          {(modLog?.length ?? 0) === 0 && <Typography sx={{ fontSize: 14, color: "text.secondary" }}>No actions recorded yet.</Typography>}
          <Stack spacing={1.5} divider={<Divider />}>
            {(modLog ?? []).map((entry) => (
              <Stack key={entry.id} direction="row" justifyContent="space-between">
                <Box>
                  <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{entry.action.replace(/_/g, " ")}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{entry.reason}</Typography>
                </Box>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {entry.moderator_username ?? "system"} · {new Date(entry.created_at).toLocaleDateString()}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Card>
      )}
    </Box>
  );
}
