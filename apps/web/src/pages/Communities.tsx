import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Avatar, Box, Button, Card, CardActionArea, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Grid, MenuItem, Skeleton, Stack, TextField, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";
import PageHeader from "../components/PageHeader";

interface Community {
  id: string; name: string; slug: string; description: string; visibility: string;
  member_count: number; post_count: number; role?: string;
}

export default function Communities() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [tab, setTab] = useState<"discover" | "mine">("discover");
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", slug: "", description: "", visibility: "public", joinPolicy: "open" });

  const query = tab === "mine" ? "?mine=true" : "?limit=40";
  const { data, isLoading } = useQuery({
    queryKey: ["communities", tab],
    queryFn: () => api.listCommunities(query) as Promise<Community[]>,
  });

  function deriveSlug(name: string) {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  }

  async function create() {
    if (form.name.trim().length < 3) { notify("Name must be at least 3 characters", "error"); return; }
    setBusy(true);
    try {
      const res = (await api.createCommunity({
        name: form.name.trim(),
        slug: form.slug || deriveSlug(form.name),
        description: form.description || undefined,
        visibility: form.visibility,
        joinPolicy: form.joinPolicy,
        rules: [],
      })) as { status: string; slug: string };
      notify(res.status === "approved" ? "Community created" : "Submitted for review — we'll notify you", "success");
      setCreateOpen(false);
      setForm({ name: "", slug: "", description: "", visibility: "public", joinPolicy: "open" });
      navigate(`/community/${res.slug}`);
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box>
      <PageHeader
        title="Communities"
        subtitle="Public spaces anyone can join, private groups by invitation."
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>New community</Button>}
      />

      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <Button size="small" variant={tab === "discover" ? "contained" : "text"} onClick={() => setTab("discover")}>Discover</Button>
        <Button size="small" variant={tab === "mine" ? "contained" : "text"} onClick={() => setTab("mine")}>My communities</Button>
      </Stack>

      {isLoading && (
        <Grid container spacing={2}>
          {[1, 2, 3, 4].map((i) => <Grid item xs={12} sm={6} md={4} key={i}><Skeleton variant="rounded" height={150} /></Grid>)}
        </Grid>
      )}

      {!isLoading && (data?.length ?? 0) === 0 && (
        <Card sx={{ p: 4, textAlign: "center" }}>
          <Typography sx={{ fontWeight: 700, mb: 1 }}>No communities yet</Typography>
          <Typography sx={{ fontSize: 14, color: "text.secondary" }}>Create the one you wish existed.</Typography>
        </Card>
      )}

      <Grid container spacing={2}>
        {(data ?? []).map((c) => (
          <Grid item xs={12} sm={6} md={4} key={c.id}>
            <Card sx={{ height: "100%" }}>
              <CardActionArea onClick={() => navigate(`/community/${c.slug}`)} sx={{ p: 2.5, height: "100%" }}>
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
                  <Avatar sx={{ bgcolor: c.visibility === "private" ? "secondary.main" : "primary.main", fontWeight: 700 }}>
                    {c.name.slice(0, 1)}
                  </Avatar>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 15 }} noWrap>{c.name}</Typography>
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      {c.member_count} member{c.member_count === 1 ? "" : "s"}
                    </Typography>
                  </Box>
                </Stack>
                <Typography sx={{ fontSize: 13.5, color: "text.secondary", mb: 1.5, minHeight: 40 }}>
                  {(c.description ?? "").slice(0, 110)}
                </Typography>
                <Stack direction="row" spacing={0.75}>
                  {c.visibility === "private" && <Chip size="small" label="Private" sx={{ height: 22, fontSize: 11 }} />}
                  {c.role && <Chip size="small" label={c.role} color="primary" variant="outlined" sx={{ height: 22, fontSize: 11 }} />}
                </Stack>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Create a community</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              New communities are reviewed before going public. That keeps discovery worth browsing.
            </Typography>
            <TextField label="Community name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, slug: deriveSlug(e.target.value) })} fullWidth />
            <TextField label="URL slug" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} helperText={`/community/${form.slug || "your-slug"}`} fullWidth />
            <TextField label="Description" multiline minRows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} fullWidth />
            <TextField select label="Visibility" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })} fullWidth>
              <MenuItem value="public">Public — anyone can find and join</MenuItem>
              <MenuItem value="private">Private — invitation or approval only</MenuItem>
              <MenuItem value="unlisted">Unlisted — link only, not in discovery</MenuItem>
            </TextField>
            <TextField select label="Join policy" value={form.joinPolicy} onChange={(e) => setForm({ ...form, joinPolicy: e.target.value })} fullWidth>
              <MenuItem value="open">Open — join instantly</MenuItem>
              <MenuItem value="approval">Approval — moderators review requests</MenuItem>
              <MenuItem value="invite_only">Invite only</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCreateOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={create} disabled={busy}>
            {busy ? <CircularProgress size={18} color="inherit" /> : "Create"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
