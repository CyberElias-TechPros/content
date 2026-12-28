import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Box, Button, Card, CardActionArea, Chip, Grid, LinearProgress, Skeleton, Stack, Typography } from "@mui/material";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import { api } from "../lib/api";
import PageHeader from "../components/PageHeader";

interface Workflow {
  id: string; title: string; slug: string; description: string; category: string;
  output_type: string; estimated_minutes: number; stepCount: number; access_level: string;
}

interface Project {
  id: string; title: string; status: string; progress_percent: number; updated_at: string;
  workflow_title: string; workflow_slug: string;
}

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", in_progress: "In progress", completed: "Completed", shared: "Shared",
};

export default function Studio() {
  const navigate = useNavigate();
  const { data: workflows, isLoading } = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.listWorkflows() as Promise<Workflow[]>,
  });
  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.listProjects() as Promise<Project[]>,
  });

  return (
    <Box>
      <PageHeader
        title="Creator Studio"
        subtitle="Guided workflows: idea → structure → finished work. No blank page, no guesswork."
      />

      {(projects?.length ?? 0) > 0 && (
        <Box sx={{ mb: 3 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>Your projects</Typography>
          <Grid container spacing={2}>
            {(projects ?? []).slice(0, 6).map((p) => (
              <Grid item xs={12} sm={6} md={4} key={p.id}>
                <Card sx={{ p: 2.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 15, lineHeight: 1.3 }}>{p.title}</Typography>
                    <Chip size="small" label={STATUS_LABEL[p.status] ?? p.status}
                      color={p.status === "completed" || p.status === "shared" ? "success" : "default"}
                      sx={{ height: 22, fontSize: 11, ml: 1 }} />
                  </Stack>
                  <Typography sx={{ fontSize: 12.5, color: "text.secondary", mb: 1 }}>{p.workflow_title}</Typography>
                  <LinearProgress variant="determinate" value={p.progress_percent} sx={{ height: 5, borderRadius: 99, mb: 1.5 }} />
                  <Button size="small" onClick={() => navigate(`/studio/project/${p.id}`)}>
                    {p.status === "completed" || p.status === "shared" ? "Review" : "Continue"}
                  </Button>
                </Card>
              </Grid>
            ))}
          </Grid>
        </Box>
      )}

      <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>Start something new</Typography>

      {isLoading && (
        <Grid container spacing={2}>
          {[1, 2, 3].map((i) => <Grid item xs={12} sm={6} md={4} key={i}><Skeleton variant="rounded" height={170} /></Grid>)}
        </Grid>
      )}

      <Grid container spacing={2}>
        {(workflows ?? []).map((w) => (
          <Grid item xs={12} sm={6} md={4} key={w.id}>
            <Card sx={{ height: "100%" }}>
              <CardActionArea onClick={() => navigate(`/studio/w/${w.slug}`)} sx={{ p: 2.5, height: "100%" }}>
                <Box sx={{ width: 38, height: 38, borderRadius: 2, bgcolor: "rgba(91,75,219,0.1)", color: "primary.main", display: "grid", placeItems: "center", mb: 1.5 }}>
                  <AutoAwesomeIcon fontSize="small" />
                </Box>
                <Typography sx={{ fontWeight: 700, fontSize: 15.5, mb: 0.75, lineHeight: 1.3 }}>{w.title}</Typography>
                <Typography sx={{ fontSize: 13.5, color: "text.secondary", mb: 1.5, minHeight: 58 }}>{w.description}</Typography>
                <Stack direction="row" spacing={1}>
                  <Chip size="small" label={`${w.stepCount} steps`} sx={{ height: 22, fontSize: 11 }} />
                  <Chip size="small" label={`${w.estimated_minutes} min`} variant="outlined" sx={{ height: 22, fontSize: 11 }} />
                </Stack>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}
