import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Box, Button, Card, Chip, Container, LinearProgress, Stack, Typography } from "@mui/material";
import { motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";

const INTERESTS = [
  "ai", "video", "design", "business", "personal-growth", "gaming",
  "learning", "writing", "music", "technology",
];

const INTEREST_LABELS: Record<string, string> = {
  ai: "AI & Automation", video: "Video & Film", design: "Design & Branding",
  business: "Business & Marketing", "personal-growth": "Personal Growth",
  gaming: "Games & Challenges", learning: "Learning & Study", writing: "Writing & Storytelling",
  music: "Music & Audio", technology: "Technology",
};

export default function Onboarding() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const { notify } = useToast();
  const [step, setStep] = useState(0);
  const [interests, setInterests] = useState<string[]>([]);
  const [communities, setCommunities] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: communityList } = useQuery({
    queryKey: ["communities", "onboarding"],
    queryFn: () => api.listCommunities("?limit=7") as Promise<{ slug: string; name: string; description: string; member_count: number }[]>,
  });

  function toggle(list: string[], value: string, setter: (v: string[]) => void) {
    setter(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      const result = (await api.completeOnboarding({ interests, joinCommunitySlugs: communities })) as {
        reward?: { xp: number };
      };
      await refresh();
      notify("You're in. Setup complete.", "success", result.reward?.xp ?? 10);
      navigate("/home", { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", py: { xs: 4, md: 8 } }}>
      <Container maxWidth="sm">
        <LinearProgress variant="determinate" value={((step + 1) / 3) * 100} sx={{ mb: 4, height: 6, borderRadius: 99 }} />

        <motion.div key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.25 }}>
          <Card sx={{ p: { xs: 3, md: 4 } }}>
            {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>{error}</Alert>}

            {step === 0 && (
              <>
                <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>What are you into?</Typography>
                <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>
                  Pick at least three. This shapes your feed and course recommendations — you can change it later.
                </Typography>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                  {INTERESTS.map((key) => (
                    <Chip key={key} label={INTEREST_LABELS[key]} onClick={() => toggle(interests, key, setInterests)}
                      color={interests.includes(key) ? "primary" : "default"}
                      variant={interests.includes(key) ? "filled" : "outlined"} sx={{ px: 1, py: 2.2, fontSize: 14 }} />
                  ))}
                </Box>
              </>
            )}

            {step === 1 && (
              <>
                <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>Find your people</Typography>
                <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>
                  Join a few communities now — a feed with nobody in it is just an empty room.
                </Typography>
                <Stack spacing={1}>
                  {(communityList ?? []).map((c) => (
                    <Card key={c.slug} variant="outlined" onClick={() => toggle(communities, c.slug, setCommunities)}
                      sx={{ p: 2, cursor: "pointer", borderColor: communities.includes(c.slug) ? "primary.main" : undefined,
                        bgcolor: communities.includes(c.slug) ? "rgba(91,75,219,0.05)" : undefined }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Box>
                          <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{c.name}</Typography>
                          <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{c.description}</Typography>
                        </Box>
                        <Chip size="small" label={communities.includes(c.slug) ? "Joining" : "Join"} color={communities.includes(c.slug) ? "primary" : "default"} />
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              </>
            )}

            {step === 2 && (
              <>
                <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>How this works</Typography>
                <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>
                  Three rules keep CreateSphere worth your time.
                </Typography>
                <Stack spacing={2}>
                  {[
                    ["Everything earns XP, nothing buys reputation", "XP levels you up. Reputation comes only from other members finding you genuinely useful — it cannot be purchased."],
                    ["Daily missions beat marathon sessions", "One lesson, one helpful reply, one puzzle. Three small actions a day compound faster than a weekend binge."],
                    ["Progress is visible, not implied", "Your level, streak and course progress are always one tap away. If it did not move, it did not happen."],
                  ].map(([title, text]) => (
                    <Box key={title}>
                      <Typography sx={{ fontWeight: 700, fontSize: 15, mb: 0.3 }}>{title}</Typography>
                      <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>{text}</Typography>
                    </Box>
                  ))}
                </Stack>
              </>
            )}

            <Stack direction="row" spacing={1.5} sx={{ mt: 4 }}>
              {step > 0 && <Button onClick={() => setStep((s) => s - 1)} disabled={busy}>Back</Button>}
              <Box sx={{ flex: 1 }} />
              {step < 2 ? (
                <Button variant="contained" onClick={() => setStep((s) => s + 1)}
                  disabled={step === 0 && interests.length < 1}>
                  Continue
                </Button>
              ) : (
                <Button variant="contained" onClick={finish} disabled={busy}>{busy ? "Setting up…" : "Enter CreateSphere"}</Button>
              )}
            </Stack>
          </Card>
        </motion.div>
      </Container>
    </Box>
  );
}
