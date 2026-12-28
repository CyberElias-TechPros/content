import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Box, Button, Card, CardActionArea, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Grid, MenuItem, Skeleton, Stack, TextField, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";
import PageHeader from "../components/PageHeader";

interface Resource {
  id: string; title: string; slug: string; description: string; resource_type: string;
  licence: string; save_count: number; author_username: string; author_name: string | null;
  category_name: string | null;
}

const TYPES = ["all", "guide", "template", "prompt", "checklist", "tool"];

export default function Resources() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [type, setType] = useState("all");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: "", description: "", body: "", resourceType: "guide", licence: "cc_by" });

  const { data, isLoading } = useQuery({
    queryKey: ["resources", type],
    queryFn: () => api.listResources(type === "all" ? "" : `?type=${type}`) as Promise<Resource[]>,
  });

  const create = useMutation({
    mutationFn: () => api.createResource(form) as Promise<{ status: string }>,
    onSuccess: () => {
      notify("Submitted for review — we'll notify you when it's live", "success");
      setOpen(false);
      setForm({ title: "", description: "", body: "", resourceType: "guide", licence: "cc_by" });
      void queryClient.invalidateQueries({ queryKey: ["resources"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  return (
    <Box>
      <PageHeader
        title="Resource Library"
        subtitle="Prompts, templates and guides shared by members. Reviewed before publishing."
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Contribute</Button>}
      />

      <Stack direction="row" spacing={1} sx={{ mb: 2, overflowX: "auto", pb: 0.5 }}>
        {TYPES.map((t) => (
          <Button key={t} size="small" variant={type === t ? "contained" : "text"} onClick={() => setType(t)}
            sx={{ textTransform: "capitalize", whiteSpace: "nowrap" }}>
            {t}
          </Button>
        ))}
      </Stack>

      {isLoading && (
        <Grid container spacing={2}>
          {[1, 2, 3].map((i) => <Grid item xs={12} md={4} key={i}><Skeleton variant="rounded" height={170} /></Grid>)}
        </Grid>
      )}

      {!isLoading && (data?.length ?? 0) === 0 && (
        <Card sx={{ p: 4, textAlign: "center" }}>
          <Typography sx={{ fontWeight: 700, mb: 1 }}>No resources of this type yet</Typography>
          <Typography sx={{ fontSize: 14, color: "text.secondary" }}>Be the first to contribute one.</Typography>
        </Card>
      )}

      <Grid container spacing={2}>
        {(data ?? []).map((r) => (
          <Grid item xs={12} sm={6} md={4} key={r.id}>
            <Card sx={{ height: "100%" }}>
              <CardActionArea onClick={() => navigate(`/resources#${r.slug}`)} sx={{ p: 2.5, height: "100%" }}>
                <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
                  <Chip size="small" label={r.resource_type} sx={{ height: 22, fontSize: 11, textTransform: "capitalize" }} />
                  <Chip size="small" label={r.licence.replace("_", " ")} variant="outlined" sx={{ height: 22, fontSize: 11 }} />
                </Stack>
                <Typography sx={{ fontWeight: 700, fontSize: 15.5, mb: 0.75, lineHeight: 1.3 }}>{r.title}</Typography>
                <Typography sx={{ fontSize: 13.5, color: "text.secondary", mb: 1.5, minHeight: 58 }}>
                  {(r.description ?? "").slice(0, 130)}
                </Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary", fontWeight: 600 }}>
                  {r.author_name ?? r.author_username} · {r.save_count} saves
                </Typography>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Contribute a resource</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              Submissions are reviewed before appearing publicly. Quality over volume.
            </Typography>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} fullWidth />
            <TextField label="Short description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} multiline minRows={2} fullWidth />
            <TextField label="Content" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} multiline minRows={6} fullWidth />
            <TextField select label="Type" value={form.resourceType} onChange={(e) => setForm({ ...form, resourceType: e.target.value })} fullWidth>
              {["guide", "template", "prompt", "checklist", "tool"].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            <TextField select label="Licence" value={form.licence} onChange={(e) => setForm({ ...form, licence: e.target.value })} fullWidth>
              <MenuItem value="cc_by">CC BY — attribution</MenuItem>
              <MenuItem value="cc_by_sa">CC BY-SA</MenuItem>
              <MenuItem value="cc0">CC0 — public domain</MenuItem>
              <MenuItem value="all_rights_reserved">All rights reserved</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} disabled={create.isPending}>Cancel</Button>
          <Button variant="contained" onClick={() => create.mutate()} disabled={create.isPending}>
            {create.isPending ? <CircularProgress size={18} color="inherit" /> : "Submit for review"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
