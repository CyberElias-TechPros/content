import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Avatar, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, MenuItem, Skeleton, Stack, Tab, Tabs, TextField, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { motion } from "framer-motion";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import PostCard, { type FeedPost } from "../components/PostCard";
import PageHeader from "../components/PageHeader";
import { levelForXp } from "@createsphere/shared-config";

interface CommunityOption { id: string; name: string; slug: string }

export default function Feed() {
  const { me } = useAuth();
  const { notify } = useToast();
  const [scope, setScope] = useState<"for-you" | "following">("for-you");
  const [composerOpen, setComposerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ communityId: "", postType: "text", title: "", body: "" });

  const { data: posts, isLoading } = useQuery({
    queryKey: ["feed", scope],
    queryFn: () => api.feed(`?scope=${scope}&limit=20`) as Promise<FeedPost[]>,
  });

  const { data: myCommunities } = useQuery({
    queryKey: ["communities", "mine"],
    queryFn: () => api.listCommunities("?mine=true") as Promise<CommunityOption[]>,
  });

  const { data: missions } = useQuery({
    queryKey: ["missions"],
    queryFn: () => api.missions() as Promise<{ id: string; title: string; description: string; progress_count: number; target_count: number; reward_xp: number; mission_type: string; completed_at: string | null }[]>,
  });

  const { data: progress } = useQuery({
    queryKey: ["rewards", "me"],
    queryFn: () => api.myRewards() as Promise<{ streak: { current: number; longest: number } }>,
  });

  const level = levelForXp(me?.total_xp ?? 0);

  async function submitPost() {
    if (!form.communityId) { notify("Choose a community first", "error"); return; }
    if (form.body.trim().length < 1) { notify("Write something first", "error"); return; }
    setBusy(true);
    try {
      const res = (await api.createPost({
        communityId: form.communityId,
        postType: form.postType,
        title: form.title || null,
        body: form.body,
        visibility: "public",
      })) as { status: string; reward?: { xp: number } };
      notify(res.status === "pending_review" ? "Submitted for community review" : "Posted", "success", res.reward?.xp);
      setComposerOpen(false);
      setForm({ communityId: form.communityId, postType: "text", title: "", body: "" });
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box>
      <PageHeader
        title={`Welcome back${me?.display_name ? `, ${me.display_name.split(" ")[0]}` : ""}`}
        subtitle={`Level ${level.level} · ${level.name} · ${me?.current_streak ?? 0} day streak`}
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setComposerOpen(true)}>Create</Button>}
      />

      <Grid container spacing={2.5}>
        <Grid item xs={12} md={8}>
          <Tabs value={scope} onChange={(_, v) => setScope(v)} sx={{ mb: 2, minHeight: 36 }}>
            <Tab value="for-you" label="For you" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
            <Tab value="following" label="Following" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
          </Tabs>

          {isLoading && (
            <Stack spacing={1.5}>
              {[1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={140} />)}
            </Stack>
          )}

          {!isLoading && (posts?.length ?? 0) === 0 && (
            <Card sx={{ p: 4, textAlign: "center" }}>
              <Typography sx={{ fontWeight: 700, mb: 1 }}>Nothing here yet</Typography>
              <Typography sx={{ fontSize: 14, color: "text.secondary", mb: 2 }}>
                {scope === "following"
                  ? "Follow a few members or join a community to fill this feed."
                  : "Join a community and start the conversation."}
              </Typography>
              <Button variant="outlined" href="/community">Browse communities</Button>
            </Card>
          )}

          {posts?.map((post, i) => (
            <motion.div key={post.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}>
              <PostCard post={post} />
            </motion.div>
          ))}
        </Grid>

        <Grid item xs={12} md={4}>
          <Card sx={{ p: 2.5, mb: 2 }}>
            <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>Your progression</Typography>
            <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
              <Box>
                <Typography sx={{ fontSize: 11, color: "text.secondary", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5 }}>Level</Typography>
                <Typography sx={{ fontSize: 22, fontWeight: 800 }}>{level.level}</Typography>
              </Box>
              <Box>
                <Typography sx={{ fontSize: 11, color: "text.secondary", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5 }}>XP</Typography>
                <Typography sx={{ fontSize: 22, fontWeight: 800 }}>{me?.total_xp ?? 0}</Typography>
              </Box>
              <Box>
                <Typography sx={{ fontSize: 11, color: "text.secondary", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5 }}>Streak</Typography>
                <Typography sx={{ fontSize: 22, fontWeight: 800 }}>{progress?.streak.current ?? 0}d</Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`${me?.coins ?? 0} coins`} />
              <Chip size="small" label={`${me?.reputation ?? 0} reputation`} color="secondary" variant="outlined" />
            </Stack>
          </Card>

          <Card sx={{ p: 2.5 }}>
            <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>Today's missions</Typography>
            {(!missions || missions.length === 0) && (
              <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>No missions scheduled right now.</Typography>
            )}
            <Stack spacing={1.5}>
              {(missions ?? []).slice(0, 4).map((m) => {
                const pct = Math.min(100, (m.progress_count / Math.max(1, m.target_count)) * 100);
                const done = Boolean(m.completed_at) || m.progress_count >= m.target_count;
                return (
                  <Box key={m.id}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.4 }}>
                      <Typography sx={{ fontSize: 13.5, fontWeight: 600, color: done ? "success.main" : "text.primary" }}>{m.title}</Typography>
                      <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>+{m.reward_xp} XP</Typography>
                    </Stack>
                    <Box sx={{ height: 4, borderRadius: 99, bgcolor: "#eceef4", overflow: "hidden" }}>
                      <Box sx={{ height: "100%", width: `${pct}%`, bgcolor: done ? "success.main" : "primary.main", transition: "width .3s" }} />
                    </Box>
                  </Box>
                );
              })}
            </Stack>
          </Card>
        </Grid>
      </Grid>

      <Dialog open={composerOpen} onClose={() => setComposerOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Create a post</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField select label="Community" value={form.communityId} onChange={(e) => setForm({ ...form, communityId: e.target.value })} fullWidth>
              {(myCommunities ?? []).map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
            {(myCommunities?.length ?? 0) === 0 && (
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>Join a community first — you post inside communities, not into the void.</Typography>
            )}
            <TextField select label="Type" value={form.postType} onChange={(e) => setForm({ ...form, postType: e.target.value })} fullWidth>
              <MenuItem value="text">Discussion</MenuItem>
              <MenuItem value="question">Question</MenuItem>
              <MenuItem value="showcase">Showcase</MenuItem>
            </TextField>
            <TextField label="Title (optional)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} fullWidth />
            <TextField label="What's on your mind?" multiline minRows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setComposerOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={submitPost} disabled={busy}>
            {busy ? <CircularProgress size={18} color="inherit" /> : "Post"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
