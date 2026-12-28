import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert, Box, Button, Card, Chip, Divider, Skeleton, Stack, Typography } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";

interface WorkflowDetail {
  id: string; title: string; slug: string; description: string; category: string;
  output_type: string; estimated_minutes: number;
  steps: { step_key: string; title: string; instructions: string; position: number; xp_reward: number; is_optional: number }[];
}

export default function StudioWorkflow() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { notify } = useToast();

  const { data: workflow, isLoading } = useQuery({
    queryKey: ["workflow", slug],
    queryFn: () => api.getWorkflow(slug!) as Promise<WorkflowDetail>,
    enabled: Boolean(slug),
  });

  const start = useMutation({
    mutationFn: () => api.createProject({ workflowSlug: slug }) as Promise<{ id: string }>,
    onSuccess: (res) => navigate(`/studio/project/${res.id}`),
    onError: (e) => notify((e as Error).message, "error"),
  });

  if (isLoading) return <Skeleton variant="rounded" height={400} />;
  if (!workflow) return <Typography>Workflow not found.</Typography>;

  return (
    <Box sx={{ maxWidth: 720, mx: "auto" }}>
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate("/studio")} sx={{ mb: 1.5 }}>
        Creator Studio
      </Button>

      <Card sx={{ p: { xs: 2.5, md: 3.5 }, mb: 2 }}>
        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
          <Chip size="small" label={workflow.category} />
          <Chip size="small" label={`${workflow.steps.length} steps`} variant="outlined" />
          <Chip size="small" label={`~${workflow.estimated_minutes} min`} variant="outlined" />
        </Stack>
        <Typography variant="h4" sx={{ fontWeight: 800, letterSpacing: "-0.02em", mb: 1.5, fontSize: { xs: 24, md: 30 } }}>
          {workflow.title}
        </Typography>
        <Typography sx={{ fontSize: 15, color: "text.secondary", mb: 2.5 }}>{workflow.description}</Typography>
        <Alert severity="info" sx={{ borderRadius: 2, mb: 2.5 }}>
          This workflow is guided, not generated. You do the thinking; the structure keeps you moving.
          Each step includes a copy-ready prompt if you want to use an AI tool alongside it.
        </Alert>
        <Button variant="contained" size="large" onClick={() => start.mutate()} disabled={start.isPending}>
          Start this workflow
        </Button>
      </Card>

      <Card sx={{ p: 3 }}>
        <Typography sx={{ fontWeight: 800, mb: 2 }}>What you'll do</Typography>
        <Stack spacing={0}>
          {workflow.steps.map((step, i) => (
            <Box key={step.step_key}>
              <Stack direction="row" spacing={2} sx={{ py: 1.5 }}>
                <Box sx={{ width: 26, height: 26, borderRadius: 99, bgcolor: "rgba(91,75,219,0.1)", color: "primary.main", display: "grid", placeItems: "center", fontSize: 13, fontWeight: 800, flexShrink: 0 }}>
                  {i + 1}
                </Box>
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography sx={{ fontWeight: 600, fontSize: 14.5 }}>{step.title}</Typography>
                    {step.is_optional === 1 && <Chip size="small" label="Optional" sx={{ height: 20, fontSize: 10 }} />}
                    <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: "text.secondary" }}>+{step.xp_reward} XP</Typography>
                  </Stack>
                  <Typography sx={{ fontSize: 13.5, color: "text.secondary", mt: 0.4 }}>{step.instructions}</Typography>
                </Box>
              </Stack>
              {i < workflow.steps.length - 1 && <Divider />}
            </Box>
          ))}
        </Stack>
      </Card>
    </Box>
  );
}
