import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Avatar, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, IconButton, MenuItem, Skeleton, Stack, Tab, Tabs, TextField, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { motion } from "framer-motion";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import PostCard, { type FeedPost } from "../components/PostCard";
import PageHeader from "../components/PageHeader";
import { usePageMeta } from "../lib/meta";
import { prepareImage } from "../lib/image";
import AddPhotoAlternateIcon from "@mui/icons-material/AddPhotoAlternate";
import CloseIcon from "@mui/icons-material/Close";
import { levelForXp } from "@createsphere/shared-config";

interface CommunityOption { id: string; name: string; slug: string }

export default function Feed() {
  const { me } = useAuth();
  const { notify } = useToast();
  const [scope, setScope] = useState<"for-you" | "following">("for-you");
  const [composerOpen, setComposerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ communityId: "", postType: "text", title: "", body: "" });
  // Attachments are uploaded before the post exists, so a failed upload never costs the member their words.
  const [attachments, setAttachments] = useState<{ id: string; url: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(false);

  usePageMeta("Home", null);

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

  const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

  /**
   * Uploads immediately on selection rather than on submit.
   *
   * Two reasons: the member sees the real image before publishing, and a 5 MB upload does not happen inside the
   * same click as "Post" (which would make a slow connection feel like a broken button). The size is checked
   * here first, so an over-limit file costs no request at all.
   */
  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const room = 4 - attachments.length;
    const chosen = Array.from(files).slice(0, room);
    if (Array.from(files).length > room) notify("Up to 4 attachments per post", "error");

    setUploading(true);
    try {
      for (const file of chosen) {
        /**
         * Prepare before measuring: a phone photo is routinely 4–8 MB, and re-encoding strips its EXIF (which
         * includes GPS coordinates) and usually drops it to a few hundred KB. Checking the original size first
         * would reject photos that are perfectly within limits once prepared.
         */
        const prepared = await prepareImage(file);
        if (prepared.size > MAX_UPLOAD_BYTES) {
          notify(`${file.name} is larger than 5 MB even after resizing`, "error");
          continue;
        }
        try {
          const upload = new File([prepared], file.name.replace(/\.\w+$/, "") + (prepared.type === "image/webp" ? ".webp" : file.name.match(/\.\w+$/)?.[0] ?? ""), { type: prepared.type });
          const res = (await api.uploadMedia(upload, { purpose: "post", fileName: upload.name })) as { id: string; url: string };
          setAttachments((prev) => [...prev, { id: res.id, url: res.url, name: file.name }]);
        } catch (err) {
          notify(`${file.name}: ${errorMessage(err)}`, "error");
        }
      }
    } finally {
      setUploading(false);
    }
  }

  /** Removing before posting also deletes the orphan, so it does not sit against the member's 100 MB. */
  async function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    try {
      await api.deleteMedia(id);
    } catch {
      // The post is unaffected either way; an orphan costs the member a little quota, not their content.
    }
  }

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
        mediaIds: attachments.map((a) => a.id),
      })) as { status: string; reward?: { xp: number } };
      notify(res.status === "pending_review" ? "Submitted for community review" : "Posted", "success", res.reward?.xp);
      setComposerOpen(false);
      setForm({ communityId: form.communityId, postType: "text", title: "", body: "" });
      setAttachments([]);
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

            {attachments.length > 0 && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {attachments.map((a) => (
                  <Box key={a.id} sx={{ position: "relative", width: 84, height: 84, borderRadius: 1.5, overflow: "hidden", bgcolor: "action.hover" }}>
                    <Box
                      component="img"
                      src={a.url}
                      alt={a.name}
                      sx={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                    <IconButton
                      size="small"
                      aria-label={`Remove ${a.name}`}
                      onClick={() => void removeAttachment(a.id)}
                      sx={{ position: "absolute", top: 2, right: 2, bgcolor: "rgba(0,0,0,0.6)", color: "#fff", "&:hover": { bgcolor: "rgba(0,0,0,0.8)" } }}
                    >
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </Box>
                ))}
              </Stack>
            )}

            <Stack direction="row" spacing={1} alignItems="center">
              <Button component="label" size="small" startIcon={<AddPhotoAlternateIcon />} disabled={uploading || attachments.length >= 4}>
                {uploading ? "Uploading…" : "Add photos"}
                <input
                  type="file"
                  hidden
                  multiple
                  accept="image/jpeg,image/png,image/gif,image/webp,image/avif,application/pdf"
                  onChange={(e) => {
                    void handleFiles(e.target.files);
                    e.target.value = ""; // so choosing the same file twice still fires
                  }}
                />
              </Button>
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                Up to 4 · resized to 2048 px and stripped of location data · JPEG, PNG, GIF, WebP, AVIF, PDF
              </Typography>
            </Stack>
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
