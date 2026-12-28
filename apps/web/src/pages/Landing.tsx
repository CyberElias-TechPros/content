import { Link as RouterLink, useNavigate } from "react-router-dom";
import { Box, Button, Card, Container, Grid, Link, Stack, Typography } from "@mui/material";
import { motion } from "framer-motion";
import GroupsIcon from "@mui/icons-material/Groups";
import SchoolIcon from "@mui/icons-material/School";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import SportsEsportsIcon from "@mui/icons-material/SportsEsports";

const PILLARS = [
  { icon: <GroupsIcon />, title: "Community", text: "Public spaces and private groups where the conversation stays useful." },
  { icon: <SchoolIcon />, title: "Learning", text: "Short, practical courses with progress you can actually see." },
  { icon: <AutoAwesomeIcon />, title: "Creation", text: "Guided workflows that take you from blank page to published work." },
  { icon: <SportsEsportsIcon />, title: "Play", text: "Daily puzzles and challenges that reset your head between tasks." },
];

export default function Landing() {
  const navigate = useNavigate();

  return (
    <Box sx={{ minHeight: "100vh", background: "radial-gradient(1200px 600px at 50% -10%, #ece9ff 0%, #f6f7fb 45%, #f6f7fb 100%)" }}>
      <Container maxWidth="lg" sx={{ py: { xs: 6, md: 10 } }}>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <Stack spacing={2.5} alignItems="center" textAlign="center">
            <Box sx={{ px: 1.5, py: 0.5, borderRadius: 99, bgcolor: "rgba(91,75,219,0.1)", color: "primary.main", fontSize: 13, fontWeight: 700 }}>
              Learn. Create. Connect. Play. Grow.
            </Box>
            <Typography variant="h2" sx={{ fontWeight: 800, letterSpacing: "-0.03em", fontSize: { xs: 38, md: 60 }, lineHeight: 1.05, maxWidth: 820 }}>
              One place for the things you actually want to get good at.
            </Typography>
            <Typography sx={{ fontSize: { xs: 16, md: 19 }, color: "text.secondary", maxWidth: 640 }}>
              Communities, courses, creation tools and daily challenges — connected by one profile and one
              progression system. Not another feed to scroll.
            </Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ pt: 1 }}>
              <Button size="large" variant="contained" onClick={() => navigate("/register")} sx={{ px: 4, py: 1.4 }}>
                Create your account
              </Button>
              <Button size="large" variant="outlined" onClick={() => navigate("/login")} sx={{ px: 4, py: 1.4 }}>
                Sign in
              </Button>
            </Stack>
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              Free to join. No credit card. Your core experience stays free.
            </Typography>
          </Stack>
        </motion.div>

        <Grid container spacing={2} sx={{ mt: { xs: 6, md: 9 } }}>
          {PILLARS.map((p, i) => (
            <Grid item xs={12} sm={6} md={3} key={p.title}>
              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.1 + i * 0.08 }}>
                <Card sx={{ p: 2.5, height: "100%" }}>
                  <Box sx={{ width: 42, height: 42, borderRadius: 2.5, bgcolor: "rgba(91,75,219,0.1)", color: "primary.main", display: "grid", placeItems: "center", mb: 1.5 }}>
                    {p.icon}
                  </Box>
                  <Typography sx={{ fontWeight: 700, mb: 0.5 }}>{p.title}</Typography>
                  <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>{p.text}</Typography>
                </Card>
              </motion.div>
            </Grid>
          ))}
        </Grid>

        <Box sx={{ mt: { xs: 7, md: 10 }, textAlign: "center" }}>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>Built around one question</Typography>
          <Typography sx={{ color: "text.secondary", maxWidth: 560, mx: "auto" }}>
            "Did I do something meaningful today?" Every part of CreateSphere is designed to make the answer yes —
            and to show you the progress afterwards.
          </Typography>
        </Box>

        <Box sx={{ mt: 6, pt: 3, borderTop: "1px solid #eceef4", textAlign: "center" }}>
          <Stack direction="row" spacing={2} justifyContent="center" flexWrap="wrap">
            <Link component={RouterLink} to="/privacy" sx={{ fontSize: 13, color: "text.secondary" }}>
              Privacy
            </Link>
            <Link component={RouterLink} to="/register" sx={{ fontSize: 13, color: "text.secondary" }}>
              Create an account
            </Link>
            <Link component={RouterLink} to="/login" sx={{ fontSize: 13, color: "text.secondary" }}>
              Sign in
            </Link>
          </Stack>
        </Box>
      </Container>
    </Box>
  );
}
