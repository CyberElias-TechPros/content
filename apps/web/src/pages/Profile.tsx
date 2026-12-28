import { useQuery } from "@tanstack/react-query";
import { Link as RouterLink, useParams } from "react-router-dom";
import {
  Avatar, Box, Button, Card, Chip, Grid, LinearProgress, Link, Skeleton, Stack, Tab, Tabs, Typography,
} from "@mui/material";
import { useState } from "react";
import LockIcon from "@mui/icons-material/Lock";
import DownloadIcon from "@mui/icons-material/Download";
import { api, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";
import { useAuth } from "../lib/auth";
import { LEVELS, levelForXp } from "@createsphere/shared-config";
import SecurityPanel from "../components/SecurityPanel";

interface PublicProfile {
  id: string; username: string; display_name: string | null; bio: string | null;
  country_code: string | null; total_xp: number; current_level: number; current_streak: number;
  reputation: number; trust_tier: string; created_at: string;
  level: { level: number; name: string; nextLevelXp: number | null };
  achievements: { key: string; name: string; description: string; unlocked_at: string | null }[];
}

interface Rewards {
  xp: { total: number; level: number; levelName: string; currentLevelXp: number; nextLevelXp: number | null };
  streak: { current: number; longest: number };
  balances: { coins: number; credits: number; reputation: number; trustTier: string };
  achievements: { key: string; name: string; description: string; unlocked_at: string | null }[];
}

export default function Profile() {
  const [exporting, setExporting] = useState(false);
  const { notify } = useToast();

  /**
   * Exports are generated in the browser from the API response rather than streamed as a file, so the member can
   * see exactly what was returned. A Blob download also works on mobile Safari, which a `window.open` of a JSON
   * endpoint often does not.
   */
  async function downloadMyData() {
    setExporting(true);
    try {
      const data = (await api.exportMyData()) as Record<string, unknown>;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `createsphere-export-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setExporting(false);
    }
  }

  const { username } = useParams();
  const { me } = useAuth();
  const [tab, setTab] = useState(0);
  const isMe = !username || username === me?.username;
  const target = username ?? me?.username;

  const { data: profile, isLoading } = useQuery({
    queryKey: ["user", target],
    queryFn: () => api.getUser(target!) as Promise<PublicProfile>,
    enabled: Boolean(target),
  });

  const { data: rewards } = useQuery({
    queryKey: ["rewards", "me"],
    queryFn: () => api.myRewards() as Promise<Rewards>,
    enabled: isMe,
  });

  const { data: communities } = useQuery({
    queryKey: ["user", target, "communities"],
    queryFn: () => api.userCommunities(target!) as Promise<{ id: string; name: string; slug: string; member_count: number }[]>,
    enabled: Boolean(target),
  });

  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.listProjects() as Promise<{ id: string; title: string; status: string; workflow_title: string }[]>,
    enabled: isMe,
  });

  if (isLoading || !profile) return <Skeleton variant="rounded" height={360} />;

  const info = levelForXp(profile.total_xp);
  const current = LEVELS.find((l) => l.level === info.level)!;
  const next = LEVELS.find((l) => l.level === info.level + 1);
  const pct = next ? ((profile.total_xp - current.xpRequired) / (next.xpRequired - current.xpRequired)) * 100 : 100;
  const achievements = rewards?.achievements ?? profile.achievements;

  return (
    <Box>
      <Card sx={{ p: { xs: 2.5, md: 3.5 }, mb: 2.5, background: "linear-gradient(135deg, rgba(91,75,219,0.09), rgba(0,184,169,0.05))" }}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2.5} alignItems={{ xs: "flex-start", sm: "center" }}>
          <Avatar sx={{ width: 74, height: 74, bgcolor: "primary.main", fontSize: 30, fontWeight: 800 }}>
            {(profile.display_name ?? profile.username).slice(0, 1).toUpperCase()}
          </Avatar>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>{profile.display_name ?? profile.username}</Typography>
            <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>@{profile.username}</Typography>
            {profile.bio && <Typography sx={{ fontSize: 14, mt: 0.75, color: "text.secondary" }}>{profile.bio}</Typography>}
            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`Level ${info.level} · ${info.name}`} color="primary" />
              <Chip size="small" label={`${profile.total_xp} XP`} />
              <Chip size="small" label={`${profile.current_streak} day streak`} variant="outlined" />
              <Chip size="small" icon={<LockIcon />} label={`${profile.reputation} reputation`} color="secondary" variant="outlined" />
            </Stack>
          </Box>
        </Stack>

        <Box sx={{ mt: 2.5 }}>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>
              {next ? `${next.xpRequired - profile.total_xp} XP to ${next.name}` : "Maximum level reached"}
            </Typography>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{Math.min(100, Math.round(pct))}%</Typography>
          </Stack>
          <LinearProgress variant="determinate" value={Math.min(100, pct)} sx={{ height: 7, borderRadius: 99 }} />
        </Box>
      </Card>

      {isMe && (
        <Card sx={{ p: 2.5, mb: 2.5 }}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "center" }}>
            <Box sx={{ flex: 1 }}>
              <Typography sx={{ fontWeight: 700 }}>Your data</Typography>
              <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>
                Download everything we hold about you as a single JSON file, or read the{" "}
                <Link component={RouterLink} to="/privacy" sx={{ fontWeight: 600 }}>privacy policy</Link>.
              </Typography>
            </Box>
            <Button
              variant="outlined"
              startIcon={<DownloadIcon />}
              disabled={exporting}
              onClick={() => void downloadMyData()}
            >
              {exporting ? "Preparing…" : "Download my data"}
            </Button>
          </Stack>
        </Card>
      )}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2, minHeight: 36 }}>
        <Tab label="Achievements" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
        <Tab label="Communities" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
        {isMe && <Tab label="Wallet" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />}
        {isMe && <Tab label="Studio projects" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />}
        {isMe && <Tab label="Security" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />}
      </Tabs>

      {tab === 0 && (
        <Grid container spacing={1.5}>
          {achievements.map((a) => {
            const unlocked = Boolean((a as { unlocked_at: string | null }).unlocked_at);
            return (
              <Grid item xs={12} sm={6} md={4} key={a.key}>
                <Card sx={{ p: 2, opacity: unlocked ? 1 : 0.55 }}>
                  <Stack direction="row" spacing={1.5} alignItems="flex-start">
                    <Box sx={{ width: 36, height: 36, borderRadius: "50%", display: "grid", placeItems: "center",
                      bgcolor: unlocked ? "success.light" : "#eceef4", flexShrink: 0, fontWeight: 800 }}>
                      {unlocked ? "★" : "?"}
                    </Box>
                    <Box>
                      <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{a.name}</Typography>
                      <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{a.description}</Typography>
                    </Box>
                  </Stack>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}

      {tab === 1 && (
        <Grid container spacing={1.5}>
          {(communities ?? []).map((c) => (
            <Grid item xs={12} sm={6} md={4} key={c.id}>
              <Card sx={{ p: 2 }}>
                <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>{c.name}</Typography>
                <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{c.member_count} members</Typography>
              </Card>
            </Grid>
          ))}
          {(communities?.length ?? 0) === 0 && <Grid item xs={12}><Typography sx={{ color: "text.secondary", fontSize: 14 }}>Not in any communities yet.</Typography></Grid>}
        </Grid>
      )}

      {tab === 2 && isMe && (
        <Grid container spacing={2}>
          {[
            { label: "Coins", value: rewards?.balances.coins ?? 0, note: "Earned, spendable, not cash-redeemable" },
            { label: "Credits", value: rewards?.balances.credits ?? 0, note: "For paid AI usage — never required for core features" },
            { label: "Reputation", value: rewards?.balances.reputation ?? 0, note: "Trust only. Cannot be purchased." },
            { label: "Longest streak", value: rewards?.streak.longest ?? 0, note: "Best consecutive days of activity" },
          ].map((item) => (
            <Grid item xs={12} sm={6} key={item.label}>
              <Card sx={{ p: 2.5 }}>
                <Typography sx={{ fontSize: 11.5, color: "text.secondary", fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.6 }}>
                  {item.label}
                </Typography>
                <Typography sx={{ fontSize: 28, fontWeight: 800, my: 0.5 }}>{item.value}</Typography>
                <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{item.note}</Typography>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      {tab === 3 && isMe && (
        <Grid container spacing={1.5}>
          {(projects ?? []).map((p) => (
            <Grid item xs={12} sm={6} key={p.id}>
              <Card sx={{ p: 2 }}>
                <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>{p.title}</Typography>
                <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{p.workflow_title} · {p.status}</Typography>
              </Card>
            </Grid>
          ))}
          {(projects?.length ?? 0) === 0 && <Grid item xs={12}><Typography sx={{ color: "text.secondary", fontSize: 14 }}>No Studio projects yet.</Typography></Grid>}
        </Grid>
      )}

      {tab === 4 && isMe && <SecurityPanel />}
    </Box>
  );
}
