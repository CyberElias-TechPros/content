import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Box, Button, Card, CardActionArea, Chip, Grid, LinearProgress, Skeleton, Stack, Typography } from "@mui/material";
import { api } from "../lib/api";
import PageHeader from "../components/PageHeader";

interface Course {
  id: string; title: string; slug: string; description: string; difficulty: string;
  estimated_minutes: number; enrollee_count: number; lesson_count: number; category_name: string | null;
}

interface MyProgress {
  course_id: string; title: string; slug: string; status: string;
  lessons_completed: number; progress_percent: number; last_activity_at: string;
}

export default function Learn() {
  const navigate = useNavigate();
  const { data: courses, isLoading } = useQuery({
    queryKey: ["courses"],
    queryFn: () => api.listCourses() as Promise<Course[]>,
  });
  const { data: myProgress } = useQuery({
    queryKey: ["learning", "progress"],
    queryFn: () => api.myLearningProgress() as Promise<MyProgress[]>,
  });

  const inProgress = (myProgress ?? []).filter((p) => p.status === "active");

  return (
    <Box>
      <PageHeader title="Learning Academy" subtitle="Short, practical courses. Progress you can actually see." />

      {inProgress.length > 0 && (
        <Box sx={{ mb: 3 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>Continue learning</Typography>
          <Grid container spacing={2}>
            {inProgress.slice(0, 3).map((p) => (
              <Grid item xs={12} sm={6} md={4} key={p.course_id}>
                <Card sx={{ p: 2.5 }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 15, mb: 0.5 }}>{p.title}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: "text.secondary", mb: 1 }}>
                    {p.lessons_completed} lesson{p.lessons_completed === 1 ? "" : "s"} completed
                  </Typography>
                  <LinearProgress variant="determinate" value={p.progress_percent} sx={{ height: 6, borderRadius: 99, mb: 1.5 }} />
                  <Button size="small" onClick={() => navigate(`/learn/${p.slug}`)}>Continue</Button>
                </Card>
              </Grid>
            ))}
          </Grid>
        </Box>
      )}

      <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>All courses</Typography>

      {isLoading && (
        <Grid container spacing={2}>
          {[1, 2, 3].map((i) => <Grid item xs={12} md={4} key={i}><Skeleton variant="rounded" height={180} /></Grid>)}
        </Grid>
      )}

      <Grid container spacing={2}>
        {(courses ?? []).map((c) => (
          <Grid item xs={12} sm={6} md={4} key={c.id}>
            <Card sx={{ height: "100%" }}>
              <CardActionArea onClick={() => navigate(`/learn/${c.slug}`)} sx={{ p: 2.5, height: "100%" }}>
                <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
                  <Chip size="small" label={c.difficulty} sx={{ height: 22, fontSize: 11, textTransform: "capitalize" }} />
                  {c.category_name && <Chip size="small" label={c.category_name} variant="outlined" sx={{ height: 22, fontSize: 11 }} />}
                </Stack>
                <Typography sx={{ fontWeight: 700, fontSize: 16, mb: 0.75, lineHeight: 1.3 }}>{c.title}</Typography>
                <Typography sx={{ fontSize: 13.5, color: "text.secondary", mb: 1.5, minHeight: 60 }}>
                  {(c.description ?? "").slice(0, 130)}
                </Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary", fontWeight: 600 }}>
                  {c.lesson_count} lessons · {c.estimated_minutes} min · {c.enrollee_count} enrolled
                </Typography>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}
