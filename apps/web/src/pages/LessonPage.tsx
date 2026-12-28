import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Divider, Skeleton, Stack, TextField, Typography,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";

interface LessonData {
  id: string; course_id: string; course_title: string; course_slug: string;
  title: string; body: string | null; content_type: string; summary: string | null;
  exercise_prompt: string | null; xp_reward: number;
  progress: { status: string; exercise_response: string | null } | null;
}

/** Minimal markdown renderer: headings, bold, italics, lists, blockquotes, hr.
 *  Deliberately dependency-free (no bundle cost, no XSS surface from raw HTML). */
function renderMarkdown(md: string) {
  const lines = md.split("\n");
  const out: JSX.Element[] = [];
  let list: string[] = [];

  const inline = (text: string) => {
    const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g).filter(Boolean);
    return parts.map((p, i) => {
      if (p.startsWith("**") && p.endsWith("**")) return <strong key={i}>{p.slice(2, -2)}</strong>;
      if (p.startsWith("*") && p.endsWith("*")) return <em key={i}>{p.slice(1, -1)}</em>;
      if (p.startsWith("`") && p.endsWith("`")) return <code key={i} style={{ background: "#f1f2f7", padding: "1px 5px", borderRadius: 4, fontSize: "0.9em" }}>{p.slice(1, -1)}</code>;
      return <span key={i}>{p}</span>;
    });
  };

  const flushList = () => {
    if (list.length === 0) return;
    out.push(
      <Box component="ul" key={`ul-${out.length}`} sx={{ pl: 3, my: 1.5 }}>
        {list.map((item, i) => (
          <Typography component="li" key={i} sx={{ fontSize: 15, lineHeight: 1.75, mb: 0.5 }}>{inline(item)}</Typography>
        ))}
      </Box>,
    );
    list = [];
  };

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (/^#{1,6}\s/.test(trimmed)) {
      flushList();
      const level = trimmed.match(/^#+/)![0].length;
      const text = trimmed.replace(/^#+\s/, "");
      out.push(
        <Typography key={idx} sx={{ fontWeight: 800, fontSize: level <= 2 ? 22 : 18, mt: 2.5, mb: 1, lineHeight: 1.3 }}>
          {text}
        </Typography>,
      );
      return;
    }
    if (/^[-*]\s/.test(trimmed) || /^\d+\.\s/.test(trimmed)) {
      list.push(trimmed.replace(/^([-*]|\d+\.)\s/, ""));
      return;
    }
    if (trimmed.startsWith(">")) {
      flushList();
      out.push(
        <Box key={idx} sx={{ borderLeft: "3px solid", borderColor: "primary.main", pl: 2, my: 1.5, color: "text.secondary" }}>
          <Typography sx={{ fontSize: 14.5, fontStyle: "italic" }}>{inline(trimmed.slice(1).trim())}</Typography>
        </Box>,
      );
      return;
    }
    if (trimmed === "---") {
      flushList();
      out.push(<Divider key={idx} sx={{ my: 2.5 }} />);
      return;
    }
    if (trimmed === "") {
      flushList();
      return;
    }
    flushList();
    out.push(<Typography key={idx} sx={{ fontSize: 15, lineHeight: 1.8, mb: 1.25 }}>{inline(trimmed)}</Typography>);
  });
  flushList();
  return out;
}

export default function LessonPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const startedAt = useRef(Date.now());
  const [seconds, setSeconds] = useState(0);
  const [exercise, setExercise] = useState("");

  const { data: lesson, isLoading } = useQuery({
    queryKey: ["lesson", id],
    queryFn: () => api.getLesson(id!) as Promise<LessonData>,
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (lesson?.progress?.exercise_response) setExercise(lesson.progress.exercise_response);
  }, [lesson?.progress?.exercise_response]);

  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - startedAt.current) / 1000)), 5000);
    return () => clearInterval(timer);
  }, []);

  // Record reading time early (no XP) so progress is not lost if the tab closes.
  useEffect(() => {
    if (!lesson || lesson.progress?.status === "completed") return;
    const save = () => {
      void api.saveLessonProgress(lesson.id, {
        status: "in_progress",
        readingSeconds: Math.round((Date.now() - startedAt.current) / 1000),
      }).catch(() => {});
    };
    const interval = setInterval(save, 60_000);
    window.addEventListener("beforeunload", save);
    return () => {
      clearInterval(interval);
      window.removeEventListener("beforeunload", save);
      save();
    };
  }, [lesson]);

  const complete = useMutation({
    mutationFn: () => api.saveLessonProgress(lesson!.id, {
      status: "completed",
      readingSeconds: seconds,
      exerciseResponse: exercise || undefined,
    }) as Promise<{ reward?: { xp: number; levelUp?: boolean }; courseCompleted?: boolean }>,
    onSuccess: (res) => {
      const msg = res.courseCompleted ? "Course complete! 🎉" : "Lesson complete";
      notify(msg, "success", res.reward?.xp);
      void queryClient.invalidateQueries({ queryKey: ["lesson", id] });
      void queryClient.invalidateQueries({ queryKey: ["course"] });
      void queryClient.invalidateQueries({ queryKey: ["learning", "progress"] });
      void queryClient.invalidateQueries({ queryKey: ["rewards", "me"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  if (isLoading) return <Skeleton variant="rounded" height={480} />;
  if (!lesson) return <Typography>Lesson not found.</Typography>;

  const isComplete = lesson.progress?.status === "completed";

  return (
    <Box sx={{ maxWidth: 760, mx: "auto" }}>
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate(`/learn/${lesson.course_slug}`)} sx={{ mb: 1.5 }}>
        {lesson.course_title}
      </Button>

      <Card sx={{ p: { xs: 2.5, md: 4 } }}>
        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
          <Chip size="small" label={`+${lesson.xp_reward} XP`} color="primary" variant="outlined" />
          {isComplete && <Chip size="small" icon={<CheckCircleIcon />} label="Completed" color="success" />}
        </Stack>

        <Typography variant="h4" sx={{ fontWeight: 800, letterSpacing: "-0.02em", mb: 2.5, fontSize: { xs: 24, md: 30 } }}>
          {lesson.title}
        </Typography>

        <Box>{renderMarkdown(lesson.body ?? "")}</Box>

        {lesson.exercise_prompt && (
          <>
            <Divider sx={{ my: 3 }} />
            <Typography sx={{ fontWeight: 800, mb: 1 }}>Practice</Typography>
            <Typography sx={{ fontSize: 14.5, color: "text.secondary", mb: 1.5 }}>{lesson.exercise_prompt}</Typography>
            <TextField
              multiline minRows={4} fullWidth
              // A placeholder is not a label: it vanishes as soon as someone types, taking the field's purpose
              // with it — and screen readers may skip it entirely.
              label="Your answer"
              placeholder="Write your answer here. It's saved with your progress."
              value={exercise}
              onChange={(e) => setExercise(e.target.value)}
              disabled={isComplete}
            />
          </>
        )}

        <Divider sx={{ my: 3 }} />

        {isComplete ? (
          <Alert severity="success" sx={{ borderRadius: 2 }}>
            You completed this lesson. Head back to the course to continue.
          </Alert>
        ) : (
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Button variant="contained" size="large" onClick={() => complete.mutate()} disabled={complete.isPending}>
              {complete.isPending ? <CircularProgress size={18} color="inherit" /> : "Mark complete"}
            </Button>
            <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
              {seconds > 0 ? `${Math.floor(seconds / 60)} min ${seconds % 60}s on this lesson` : ""}
            </Typography>
          </Stack>
        )}
      </Card>
    </Box>
  );
}
