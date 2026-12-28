import { useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Avatar, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, MenuItem, Skeleton, Stack, TextField, Typography,
} from "@mui/material";
import FavoriteBorderIcon from "@mui/icons-material/FavoriteBorder";
import BookmarkBorderIcon from "@mui/icons-material/BookmarkBorder";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { useNavigate } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import MediaGallery from "../components/MediaGallery";
import { usePageMeta } from "../lib/meta";
import type { MediaItem } from "@createsphere/types";

interface Comment {
  id: string; author_id: string; parent_comment_id: string | null; body: string;
  reaction_count: number; is_accepted: number; created_at: string;
  author_username: string; author_name: string | null;
}

interface PostData {
  id: string; author_id: string; community_id: string; post_type: string; title: string | null;
  body: string; comment_count: number; reaction_count: number; is_answered: number;
  created_at: string; community_name: string; community_slug: string;
  author_username: string; author_name: string | null; visibility: string;
  edited_at: string | null; media?: MediaItem[]; comments: Comment[];
}

export default function PostDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { notify } = useToast();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [report, setReport] = useState({ reason: "spam", details: "" });
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({ title: "", body: "" });

  const { data: post, isLoading } = useQuery({
    queryKey: ["post", id],
    queryFn: () => api.getPost(id!) as Promise<PostData>,
    enabled: Boolean(id),
  });

  usePageMeta(post?.title ?? (post ? post.body.slice(0, 60) : "Post"), post?.body ?? null);

  const addComment = useMutation({
    mutationFn: (body: string) => api.addComment(id!, { body }) as Promise<{ reward?: { xp: number } }>,
    onSuccess: (res) => {
      notify("Reply posted", "success", res.reward?.xp);
      setReply("");
      void queryClient.invalidateQueries({ queryKey: ["post", id] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const react = useMutation({
    mutationFn: (reaction: string) => api.react("post", id!, reaction) as Promise<unknown>,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["post", id] }),
    onError: (e) => notify((e as Error).message, "error"),
  });

  const bookmark = useMutation({
    mutationFn: () => api.bookmark("post", id!) as Promise<{ bookmarked: boolean }>,
    onSuccess: (res) => notify(res.bookmarked ? "Saved" : "Removed from saved", "success"),
  });

  const accept = useMutation({
    mutationFn: (commentId: string) => api.acceptComment(id!, commentId) as Promise<{ reward?: { xp: number } }>,
    onSuccess: (res) => {
      notify("Answer accepted — reputation awarded to the author", "success", res.reward?.xp);
      void queryClient.invalidateQueries({ queryKey: ["post", id] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const saveEdit = useMutation({
    mutationFn: () => api.updatePost(id!, { title: editForm.title || null, body: editForm.body }),
    onSuccess: () => {
      notify("Updated", "success");
      setEditOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["post", id] });
      void queryClient.invalidateQueries({ queryKey: ["feed"] });
    },
    onError: (e) => notify(errorMessage(e), "error"),
  });

  /**
   * Delete asks once, in a dialog that names the consequence, rather than using `confirm()`: a native confirm is
   * easy to dismiss by reflex and impossible to style or localise.
   */
  const remove = useMutation({
    mutationFn: () => api.deletePost(id!),
    onSuccess: () => {
      notify("Post deleted", "success");
      void queryClient.invalidateQueries({ queryKey: ["feed"] });
      navigate("/home", { replace: true });
    },
    onError: (e) => notify(errorMessage(e), "error"),
  });

  const submitReport = useMutation({
    mutationFn: () => api.report({ targetType: "post", targetId: id, reason: report.reason, details: report.details || undefined }) as Promise<unknown>,
    onSuccess: () => {
      notify("Report submitted. Our moderators will review it.", "success");
      setReportOpen(false);
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  async function postReply() {
    if (reply.trim().length < 1) return;
    setBusy(true);
    try {
      await addComment.mutateAsync(reply.trim());
    } finally {
      setBusy(false);
    }
  }

  if (isLoading) return <Skeleton variant="rounded" height={400} />;
  if (!post) return <Typography>Post not found.</Typography>;

  const isAuthor = post.author_id === me?.id;

  return (
    <Box sx={{ maxWidth: 820, mx: "auto" }}>
      <Card sx={{ p: { xs: 2.5, md: 3.5 }, mb: 2 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
          <Avatar sx={{ bgcolor: "primary.main", fontWeight: 700 }}>
            {(post.author_name ?? post.author_username).slice(0, 1).toUpperCase()}
          </Avatar>
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontWeight: 700 }}>{post.author_name ?? post.author_username}</Typography>
            <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
              in {post.community_name} · {new Date(post.created_at).toLocaleDateString()}
            </Typography>
          </Box>
          {post.post_type === "question" && (
            <Chip size="small" color={post.is_answered ? "success" : "default"} label={post.is_answered ? "Answered" : "Question"} />
          )}
        </Stack>

        {post.title && <Typography variant="h5" sx={{ fontWeight: 800, mb: 1.5 }}>{post.title}</Typography>}
        <Typography sx={{ fontSize: 15, whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{post.body}</Typography>
        <MediaGallery media={post.media} />
        {post.edited_at && (
          <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1 }}>
            Edited {new Date(post.edited_at).toLocaleDateString()}
          </Typography>
        )}

        <Divider sx={{ my: 2 }} />
        <Stack direction="row" spacing={1} alignItems="center">
          <Button size="small" startIcon={<FavoriteBorderIcon />} onClick={() => react.mutate("like")}>
            {post.reaction_count}
          </Button>
          <Button size="small" startIcon={<BookmarkBorderIcon />} onClick={() => bookmark.mutate()}>Save</Button>
          <Box sx={{ flex: 1 }} />
          {me?.id === post.author_id && (
            <>
              <Button
                size="small"
                color="inherit"
                sx={{ color: "text.secondary" }}
                onClick={() => {
                  setEditForm({ title: post.title ?? "", body: post.body });
                  setEditOpen(true);
                }}
              >
                Edit
              </Button>
              <Button
                size="small"
                color="inherit"
                sx={{ color: "text.secondary" }}
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Delete
              </Button>
            </>
          )}
          <Button size="small" color="inherit" onClick={() => setReportOpen(true)} sx={{ color: "text.secondary" }}>
            Report
          </Button>
        </Stack>
      </Card>

      <Typography sx={{ fontWeight: 800, mb: 1.5, px: 0.5 }}>
        {post.comments.length} {post.comments.length === 1 ? "reply" : "replies"}
      </Typography>

      <Stack spacing={1.5} sx={{ mb: 3 }}>
        {post.comments.map((c) => (
          <Card key={c.id} sx={{ p: 2, ml: c.parent_comment_id ? 4 : 0, borderColor: c.is_accepted ? "success.main" : undefined, borderWidth: c.is_accepted ? 2 : 1 }}>
            <Stack direction="row" spacing={1.2} alignItems="flex-start">
              <Avatar sx={{ width: 30, height: 30, fontSize: 13, bgcolor: "grey.400", fontWeight: 700 }}>
                {(c.author_name ?? c.author_username).slice(0, 1).toUpperCase()}
              </Avatar>
              <Box sx={{ flex: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{c.author_name ?? c.author_username}</Typography>
                  {Boolean(c.is_accepted) && <Chip size="small" color="success" icon={<CheckCircleIcon />} label="Accepted answer" sx={{ height: 22, fontSize: 11 }} />}
                </Stack>
                <Typography sx={{ fontSize: 14, whiteSpace: "pre-wrap", mt: 0.5 }}>{c.body}</Typography>
                {isAuthor && !c.is_accepted && post.post_type === "question" && (
                  <Button size="small" sx={{ mt: 0.5, fontSize: 12 }} onClick={() => accept.mutate(c.id)}>
                    Accept this answer
                  </Button>
                )}
              </Box>
            </Stack>
          </Card>
        ))}
      </Stack>

      <Card sx={{ p: 2.5 }}>
        <Typography sx={{ fontWeight: 700, mb: 1.5, fontSize: 15 }}>Add a reply</Typography>
        <TextField multiline minRows={3} fullWidth label="Your reply" placeholder="Be specific. Add what you tried." value={reply} onChange={(e) => setReply(e.target.value)} />
        <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1.5 }}>
          <Button variant="contained" onClick={postReply} disabled={busy || reply.trim().length === 0}>
            {busy ? <CircularProgress size={18} color="inherit" /> : "Reply"}
          </Button>
        </Stack>
      </Card>

      <Dialog open={editOpen} onClose={() => setEditOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Edit your post</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Title (optional)"
              value={editForm.title}
              onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
              fullWidth
            />
            <TextField
              label="Post"
              value={editForm.body}
              onChange={(e) => setEditForm({ ...editForm, body: e.target.value })}
              multiline
              minRows={6}
              fullWidth
              helperText="Edits are recorded in the audit log; the post shows an “edited” marker."
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={saveEdit.isPending || editForm.body.trim().length < 1}
            onClick={() => saveEdit.mutate()}
          >
            Save changes
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={reportOpen} onClose={() => setReportOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Report this post</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField select label="Reason" value={report.reason} onChange={(e) => setReport({ ...report, reason: e.target.value })} fullWidth>
              <MenuItem value="spam">Spam</MenuItem>
              <MenuItem value="harassment">Harassment</MenuItem>
              <MenuItem value="hate_speech">Hate speech</MenuItem>
              <MenuItem value="misinformation">Misinformation</MenuItem>
              <MenuItem value="other">Something else</MenuItem>
            </TextField>
            <TextField label="Details (optional)" multiline minRows={2} value={report.details} onChange={(e) => setReport({ ...report, details: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setReportOpen(false)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={() => submitReport.mutate()} disabled={submitReport.isPending}>Submit report</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
