import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, LinearProgress, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";

interface InputField {
  key: string; label: string; type: "text" | "textarea" | "select"; placeholder?: string;
  required?: boolean; options?: string[];
}

interface Step {
  step_key: string; title: string; instructions: string; prompt_template: string | null;
  input_fields: InputField[]; output_field: string | null; position: number; is_optional: number;
  state: { status: string; response: Record<string, unknown>; completedAt: string | null };
}

interface ProjectData {
  id: string; title: string; status: string; progress_percent: number; answers: Record<string, unknown>;
  workflow_title: string; workflow_slug: string; shared_post_id: string | null;
  steps: Step[];
}

export default function StudioProject() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [activeIdx, setActiveIdx] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCommunity, setShareCommunity] = useState("");

  const { data: project, isLoading } = useQuery({
    queryKey: ["project", id],
    queryFn: () => api.getProject(id!) as Promise<ProjectData>,
    enabled: Boolean(id),
  });

  const { data: myCommunities } = useQuery({
    queryKey: ["communities", "mine"],
    queryFn: () => api.listCommunities("?mine=true") as Promise<{ id: string; name: string }[]>,
  });

  const activeStep = project?.steps[activeIdx];

  // Hydrate the form when the active step changes.
  useEffect(() => {
    if (!activeStep) return;
    const initial: Record<string, string> = {};
    for (const field of activeStep.input_fields) {
      const existing = activeStep.state.response?.[field.key];
      initial[field.key] = typeof existing === "string" ? existing : "";
    }
    setValues(initial);
  }, [activeStep]);

  /** Fill prompt slots with earlier answers so each step builds on the last. */
  const filledPrompt = useMemo(() => {
    if (!activeStep?.prompt_template) return null;
    let out = activeStep.prompt_template;
    const answers = { ...(project?.answers ?? {}), ...values };
    for (const [key, val] of Object.entries(answers)) {
      if (typeof val === "string") out = out.replaceAll(`{${key}}`, val);
    }
    return out;
  }, [activeStep, project?.answers, values]);

  const completeStep = useMutation({
    mutationFn: (payload: { responses: Record<string, string>; skipped?: boolean }) =>
      api.completeStep(project!.id, activeStep!.step_key, payload) as Promise<{
        stepStatus: string; reward?: { xp: number }; projectCompleted: boolean;
      }>,
    onSuccess: (res) => {
      notify(res.stepStatus === "skipped" ? "Step skipped" : "Step complete", "success", res.reward?.xp);
      void queryClient.invalidateQueries({ queryKey: ["project", id] });
      if (res.projectCompleted) {
        notify("Workflow complete — share it or start another", "success");
      } else {
        setActiveIdx((i) => Math.min(i + 1, (project?.steps.length ?? 1) - 1));
      }
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const share = useMutation({
    mutationFn: () => api.shareProject(project!.id, { communityId: shareCommunity }) as Promise<{ sharedPostId: string }>,
    onSuccess: (res) => {
      notify("Shared to your community", "success");
      setShareOpen(false);
      navigate(`/post/${res.sharedPostId}`);
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  if (isLoading) return <Skeleton variant="rounded" height={460} />;
  if (!project) return <Typography>Project not found.</Typography>;

  const isDone = project.status === "completed" || project.status === "shared";
  const missingRequired = (activeStep?.input_fields ?? []).filter(
    (f) => f.required && !String(values[f.key] ?? "").trim(),
  ).length;

  return (
    <Box sx={{ maxWidth: 820, mx: "auto" }}>
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate("/studio")} sx={{ mb: 1.5 }}>
        Creator Studio
      </Button>

      <Card sx={{ p: { xs: 2.5, md: 3 }, mb: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 800, letterSpacing: "-0.02em" }}>{project.title}</Typography>
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{project.workflow_title}</Typography>
          </Box>
          <Chip size="small" label={isDone ? "Completed" : `${project.progress_percent}%`}
            color={isDone ? "success" : "default"} />
        </Stack>
        <LinearProgress variant="determinate" value={project.progress_percent} sx={{ height: 6, borderRadius: 99, mt: 1.5 }} />
      </Card>

      <Stack direction="row" spacing={1} sx={{ mb: 2, overflowX: "auto", pb: 0.5 }}>
        {project.steps.map((s, i) => {
          const done = s.state.status === "completed" || s.state.status === "skipped";
          return (
            <Chip
              key={s.step_key}
              label={`${i + 1}. ${s.title}`}
              onClick={() => setActiveIdx(i)}
              color={i === activeIdx ? "primary" : done ? "success" : "default"}
              variant={i === activeIdx ? "filled" : "outlined"}
              icon={done && i !== activeIdx ? <CheckCircleIcon /> : undefined}
              sx={{ borderRadius: 2, height: 34 }}
            />
          );
        })}
      </Stack>

      {activeStep && (
        <Card sx={{ p: { xs: 2.5, md: 3.5 } }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 800, color: "primary.main", textTransform: "uppercase", letterSpacing: 0.6 }}>
              Step {activeStep.position} of {project.steps.length}
            </Typography>
            {activeStep.is_optional === 1 && <Chip size="small" label="Optional" sx={{ height: 20, fontSize: 10 }} />}
            {activeStep.state.status === "completed" && <Chip size="small" icon={<CheckCircleIcon />} label="Done" color="success" sx={{ height: 20, fontSize: 10 }} />}
          </Stack>

          <Typography sx={{ fontWeight: 800, fontSize: 20, mb: 1 }}>{activeStep.title}</Typography>
          <Typography sx={{ fontSize: 14.5, color: "text.secondary", mb: 2.5, lineHeight: 1.7 }}>{activeStep.instructions}</Typography>

          {filledPrompt && (
            <Alert
              severity="info"
              sx={{ borderRadius: 2, mb: 2.5 }}
              action={
                <Tooltip title="Copy prompt">
                  <Button size="small" startIcon={<ContentCopyIcon />} onClick={() => {
                    void navigator.clipboard.writeText(filledPrompt);
                    notify("Prompt copied", "success");
                  }}>
                    Copy
                  </Button>
                </Tooltip>
              }
            >
              <Typography sx={{ fontSize: 12, fontWeight: 800, mb: 0.5 }}>PROMPT YOU CAN USE</Typography>
              <Typography sx={{ fontSize: 13, whiteSpace: "pre-wrap", fontFamily: "monospace" }}>{filledPrompt}</Typography>
            </Alert>
          )}

          <Stack spacing={2}>
            {activeStep.input_fields.map((field) => {
              const shared = {
                key: field.key,
                label: field.label,
                value: values[field.key] ?? "",
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [field.key]: e.target.value })),
                fullWidth: true as const,
                required: field.required,
                disabled: activeStep.state.status === "completed" || isDone,
                placeholder: field.placeholder,
              };
              if (field.type === "textarea") return <TextField {...shared} multiline minRows={4} />;
              if (field.type === "select") {
                return (
                  <TextField {...shared} select>
                    {(field.options ?? []).map((opt) => <MenuItem key={opt} value={opt}>{opt}</MenuItem>)}
                  </TextField>
                );
              }
              return <TextField {...shared} />;
            })}
          </Stack>

          <Divider sx={{ my: 3 }} />

          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            {activeStep.state.status !== "completed" && !isDone && (
              <Button
                variant="contained"
                onClick={() => completeStep.mutate({ responses: values })}
                disabled={completeStep.isPending || (missingRequired > 0 && activeStep.is_optional !== 1)}
              >
                {completeStep.isPending ? <CircularProgress size={18} color="inherit" /> : "Save & continue"}
              </Button>
            )}
            {activeStep.is_optional === 1 && activeStep.state.status !== "completed" && !isDone && (
              <Button onClick={() => completeStep.mutate({ responses: {}, skipped: true })} disabled={completeStep.isPending}>
                Skip this step
              </Button>
            )}
            <Box sx={{ flex: 1 }} />
            {activeIdx > 0 && <Button onClick={() => setActiveIdx((i) => i - 1)}>Previous</Button>}
            {activeIdx < project.steps.length - 1 && (
              <Button onClick={() => setActiveIdx((i) => i + 1)} disabled={activeStep.state.status !== "completed"}>
                Next
              </Button>
            )}
          </Stack>

          {missingRequired > 0 && activeStep.is_optional !== 1 && (
            <Typography sx={{ fontSize: 12.5, color: "warning.main", mt: 1 }}>
              Fill in the required fields to continue.
            </Typography>
          )}
        </Card>
      )}

      {isDone && (
        <Card sx={{ p: 3, mt: 2 }}>
          <Typography sx={{ fontWeight: 800, mb: 1 }}>Workflow complete</Typography>
          <Typography sx={{ fontSize: 14, color: "text.secondary", mb: 2 }}>
            Your answers are saved. Share it as a showcase post so others can see the process, not just the result.
          </Typography>
          {project.shared_post_id ? (
            <Button variant="outlined" onClick={() => navigate(`/post/${project.shared_post_id}`)}>View shared post</Button>
          ) : (
            <Button variant="contained" onClick={() => setShareOpen(true)}>Share to a community</Button>
          )}
        </Card>
      )}

      <Dialog open={shareOpen} onClose={() => setShareOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Share this project</DialogTitle>
        <DialogContent>
          <TextField select fullWidth label="Community" value={shareCommunity} onChange={(e) => setShareCommunity(e.target.value)} sx={{ mt: 1 }}>
            {(myCommunities ?? []).map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 1.5 }}>
            This creates a showcase post with your workflow answers.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setShareOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={() => share.mutate()} disabled={!shareCommunity || share.isPending}>Share</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
