import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Box, Button, Card, Chip, Divider, LinearProgress, Skeleton, Stack, Typography,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import PlayCircleOutlineIcon from "@mui/icons-material/PlayCircleOutline";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";

interface CourseData {
  id: string; title: string; slug: string; description: string; long_description: string | null;
  difficulty: string; estimated_minutes: number; enrollee_count: number; category_name: string | null;
  lessons: { id: string; title: string; summary: string | null; estimated_minutes: number; xp_reward: number }[];
  progress: { enrolment: { lessons_completed: number; progress_percent: number; status: string } | null; completedLessonIds: string[] } | null;
}

export default function CourseDetail() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const { data: course, isLoading } = useQuery({
    queryKey: ["course", slug],
    queryFn: () => api.getCourse(slug!) as Promise<CourseData>,
    enabled: Boolean(slug),
  });

  const enrol = useMutation({
    mutationFn: () => api.enrol(course!.id) as Promise<unknown>,
    onSuccess: () => {
      notify("You're enrolled — lesson 1 is ready", "success");
      void queryClient.invalidateQueries({ queryKey: ["course", slug] });
      void queryClient.invalidateQueries({ queryKey: ["learning", "progress"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  if (isLoading) return <Skeleton variant="rounded" height={420} />;
  if (!course) return <Typography>Course not found.</Typography>;

  const completed = new Set(course.progress?.completedLessonIds ?? []);
  const nextLesson = course.lessons.find((l) => !completed.has(l.id)) ?? course.lessons[0];
  const pct = course.progress?.enrolment?.progress_percent ?? 0;
  const isEnrolled = Boolean(course.progress?.enrolment);

  return (
    <Box sx={{ maxWidth: 880, mx: "auto" }}>
      <Card sx={{ p: { xs: 2.5, md: 4 }, mb: 2.5, background: "linear-gradient(135deg, rgba(91,75,219,0.08), rgba(0,184,169,0.05))" }}>
        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
          <Chip size="small" label={course.difficulty} sx={{ textTransform: "capitalize" }} />
          {course.category_name && <Chip size="small" label={course.category_name} variant="outlined" />}
        </Stack>
        <Typography variant="h4" sx={{ fontWeight: 800, letterSpacing: "-0.02em", mb: 1.5, fontSize: { xs: 26, md: 34 } }}>
          {course.title}
        </Typography>
        <Typography sx={{ fontSize: 15.5, color: "text.secondary", mb: 2 }}>{course.description}</Typography>
        <Typography sx={{ fontSize: 13.5, color: "text.secondary", mb: 2.5 }}>
          {course.lessons.length} lessons · {course.estimated_minutes} minutes · {course.enrollee_count} enrolled
        </Typography>

        {isEnrolled && (
          <Box sx={{ mb: 2 }}>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: "text.secondary" }}>Progress</Typography>
              <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>{pct}%</Typography>
            </Stack>
            <LinearProgress variant="determinate" value={pct} sx={{ height: 6, borderRadius: 99 }} />
          </Box>
        )}

        <Stack direction="row" spacing={1.5}>
          {isEnrolled ? (
            <Button variant="contained" startIcon={<PlayCircleOutlineIcon />} onClick={() => navigate(`/lesson/${nextLesson?.id}`)} disabled={!nextLesson}>
              {completed.size > 0 ? "Continue course" : "Start lesson 1"}
            </Button>
          ) : (
            <Button variant="contained" onClick={() => enrol.mutate()} disabled={enrol.isPending}>Enrol free</Button>
          )}
        </Stack>
      </Card>

      <Card sx={{ p: 3 }}>
        {course.long_description && (
          <>
            <Typography sx={{ fontWeight: 800, mb: 1 }}>About this course</Typography>
            <Typography sx={{ fontSize: 14.5, whiteSpace: "pre-wrap", color: "text.secondary", mb: 2.5 }}>
              {course.long_description}
            </Typography>
            <Divider sx={{ mb: 2.5 }} />
          </>
        )}

        <Typography sx={{ fontWeight: 800, mb: 1.5 }}>Lessons</Typography>
        <Stack spacing={1}>
          {course.lessons.map((lesson, i) => {
            const done = completed.has(lesson.id);
            return (
              <Card
                key={lesson.id}
                variant="outlined"
                onClick={() => navigate(`/lesson/${lesson.id}`)}
                sx={{ p: 2, cursor: "pointer", borderColor: done ? "success.light" : undefined,
                  bgcolor: done ? "rgba(46,125,50,0.04)" : undefined }}
              >
                <Stack direction="row" spacing={1.5} alignItems="center">
                  {done ? <CheckCircleIcon color="success" fontSize="small" /> : <Typography sx={{ fontSize: 13, fontWeight: 800, color: "text.secondary", width: 18 }}>{i + 1}</Typography>}
                  <Box sx={{ flex: 1 }}>
                    <Typography sx={{ fontWeight: 600, fontSize: 14.5 }}>{lesson.title}</Typography>
                    {lesson.summary && <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{lesson.summary}</Typography>}
                  </Box>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", whiteSpace: "nowrap" }}>
                    {lesson.estimated_minutes} min · +{lesson.xp_reward} XP
                  </Typography>
                </Stack>
              </Card>
            );
          })}
        </Stack>
      </Card>
    </Box>
  );
}
