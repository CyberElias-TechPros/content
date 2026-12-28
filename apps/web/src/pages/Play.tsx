import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Grid, Stack, Tab, Tabs, Typography,
} from "@mui/material";
import TimerIcon from "@mui/icons-material/Timer";
import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import { generateWordSearch, type WordSearchPuzzle } from "@createsphere/game-engine";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";
import PageHeader from "../components/PageHeader";

const CATEGORY = "animals";
const SIZE = 10;

interface LeaderRow {
  username: string; display_name: string | null; best_score: number; best_time: number; plays: number;
}

interface SessionResponse { sessionId: string; seed: string; resumed: boolean }

export default function Play() {
  const { notify } = useToast();
  const [tab, setTab] = useState(0);
  const [puzzle, setPuzzle] = useState<WordSearchPuzzle | null>(null);
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [found, setFound] = useState<string[]>([]);
  const [selecting, setSelecting] = useState<{ row: number; col: number } | null>(null);
  const [hover, setHover] = useState<{ row: number; col: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [submitted, setSubmitted] = useState(false);

  const { data: games } = useQuery({
    queryKey: ["games"],
    queryFn: () => api.listGames() as Promise<{ id: string; slug: string; name: string; description: string; daily_limit: number }[]>,
  });

  const { data: leaderboard } = useQuery({
    queryKey: ["leaderboard"],
    queryFn: () => api.gameLeaderboard("word-search") as Promise<LeaderRow[]>,
  });

  const game = games?.find((g) => g.slug === "word-search");

  useEffect(() => {
    if (!session || submitted) return;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [session, submitted]);

  // Puzzle is generated locally from the server seed: identical for everyone, zero server cost.
  useEffect(() => {
    if (session && !puzzle) {
      setPuzzle(generateWordSearch(CATEGORY, SIZE, 8, session.seed));
    }
  }, [session, puzzle]);

  const start = useMutation({
    mutationFn: () => api.startGameSession(game!.id) as Promise<SessionResponse>,
    onSuccess: (res) => {
      setSession(res);
      setFound([]);
      setElapsed(0);
      setSubmitted(false);
      setPuzzle(null);
      if (res.resumed) notify("Resuming today's puzzle", "info");
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const submit = useMutation({
    mutationFn: () => api.submitGameResult({
      sessionId: session!.sessionId,
      score: Math.max(0, found.length * 100 - elapsed),
      result: { wordsFound: found.length, wordsTotal: puzzle?.words.length ?? 0, durationSeconds: elapsed },
      idempotencyKey: `game-${session!.sessionId}`,
    }) as Promise<{ reward?: { xp: number }; verification: string }>,
    onSuccess: (res) => {
      setSubmitted(true);
      notify(res.verification === "accepted" ? "Result recorded" : "Result under review", res.verification === "accepted" ? "success" : "warning", res.reward?.xp);
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  /** Selection: click a start letter, then an end letter. Straight lines only. */
  const checkSelection = useCallback((from: { row: number; col: number }, to: { row: number; col: number }) => {
    if (!puzzle) return;
    const dr = Math.sign(to.row - from.row);
    const dc = Math.sign(to.col - from.col);
    const len = Math.max(Math.abs(to.row - from.row), Math.abs(to.col - from.col)) + 1;
    if (Math.abs(to.row - from.row) !== 0 && Math.abs(to.col - from.col) !== 0 &&
        Math.abs(to.row - from.row) !== Math.abs(to.col - from.col)) return;

    let text = "";
    for (let i = 0; i < len; i++) text += puzzle.grid[from.row + dr * i][from.col + dc * i];
    const reversed = text.split("").reverse().join("");
    const match = puzzle.words.find((w) => (w.word === text || w.word === reversed) && !found.includes(w.word));
    if (match) {
      const next = [...found, match.word];
      setFound(next);
      if (next.length === puzzle.words.length) {
        notify("All words found! Submitting your result…", "success");
        setTimeout(() => submit.mutate(), 600);
      }
    }
    setSelecting(null);
    setHover(null);
  }, [puzzle, found, notify, submit]);

  const cellsInLine = useMemo(() => {
    if (!selecting || !hover) return new Set<string>();
    const dr = Math.sign(hover.row - selecting.row);
    const dc = Math.sign(hover.col - selecting.col);
    const len = Math.max(Math.abs(hover.row - selecting.row), Math.abs(hover.col - selecting.col)) + 1;
    const set = new Set<string>();
    for (let i = 0; i < len; i++) set.add(`${selecting.row + dr * i}-${selecting.col + dc * i}`);
    return set;
  }, [selecting, hover]);

  const foundCells = useMemo(() => {
    const set = new Set<string>();
    if (!puzzle) return set;
    for (const w of puzzle.words.filter((x) => found.includes(x.word))) {
      const dr = w.dir.includes("S") ? 1 : w.dir.includes("N") ? -1 : 0;
      const dc = w.dir.includes("E") ? 1 : w.dir.includes("W") ? -1 : 0;
      for (let i = 0; i < w.word.length; i++) set.add(`${w.row + dr * i}-${w.col + dc * i}`);
    }
    return set;
  }, [puzzle, found]);

  const mmss = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <Box>
      <PageHeader title="Play" subtitle="A daily reset for your head. Three attempts, one leaderboard." />

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2, minHeight: 36 }}>
        <Tab label="Word Search" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
        <Tab label="Leaderboard" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
      </Tabs>

      {tab === 0 && (
        <Grid container spacing={2.5}>
          <Grid item xs={12} md={7}>
            <Card sx={{ p: { xs: 2, md: 3 } }}>
              {!session && (
                <Box sx={{ textAlign: "center", py: 4 }}>
                  <Typography sx={{ fontWeight: 800, fontSize: 20, mb: 1 }}>Daily Word Search</Typography>
                  <Typography sx={{ fontSize: 14, color: "text.secondary", mb: 2.5, maxWidth: 380, mx: "auto" }}>
                    Find all 8 hidden words. The puzzle runs entirely in your browser — it starts instantly
                    and works offline.
                  </Typography>
                  <Button variant="contained" size="large" onClick={() => start.mutate()} disabled={start.isPending || !game}>
                    {start.isPending ? <CircularProgress size={20} color="inherit" /> : "Start today's puzzle"}
                  </Button>
                  {game && <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 2 }}>Up to {game.daily_limit} games per day</Typography>}
                </Box>
              )}

              {session && puzzle && (
                <>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <Chip icon={<TimerIcon />} label={mmss} variant="outlined" />
                      <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.secondary" }}>
                        {found.length}/{puzzle.words.length} found
                      </Typography>
                    </Stack>
                    {submitted && <Chip label="Submitted" color="success" size="small" />}
                  </Stack>

                  <Box sx={{
                    display: "grid",
                    gridTemplateColumns: `repeat(${puzzle.size}, 1fr)`,
                    gap: 0.4,
                    userSelect: "none",
                    touchAction: "manipulation",
                  }}>
                    {puzzle.grid.map((row, r) =>
                      row.map((letter, c) => {
                        const key = `${r}-${c}`;
                        const isFound = foundCells.has(key);
                        const isSelected = cellsInLine.has(key);
                        return (
                          <Box
                            key={key}
                            onClick={() => {
                              if (!selecting) setSelecting({ row: r, col: c });
                              else checkSelection(selecting, { row: r, col: c });
                            }}
                            onMouseEnter={() => selecting && setHover({ row: r, col: c })}
                            sx={{
                              aspectRatio: "1",
                              display: "grid",
                              placeItems: "center",
                              borderRadius: 1.2,
                              cursor: "pointer",
                              fontWeight: 700,
                              fontSize: { xs: 13, sm: 15 },
                              bgcolor: isFound ? "success.light" : isSelected ? "primary.light" : "#f4f5fa",
                              color: isFound ? "#0b3d24" : isSelected ? "#fff" : "text.primary",
                              transition: "background-color .12s",
                              "&:hover": { bgcolor: isFound ? "success.light" : "#e8e9f5" },
                            }}
                          >
                            {letter}
                          </Box>
                        );
                      }),
                    )}
                  </Box>

                  <Button size="small" sx={{ mt: 2 }} onClick={() => { setSession(null); setPuzzle(null); setFound([]); }}>
                    End puzzle
                  </Button>
                </>
              )}
            </Card>
          </Grid>

          <Grid item xs={12} md={5}>
            <Card sx={{ p: 2.5 }}>
              <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>Words to find</Typography>
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                {(puzzle?.words ?? []).map((w) => (
                  <Chip
                    key={w.word}
                    label={w.word}
                    color={found.includes(w.word) ? "success" : "default"}
                    variant={found.includes(w.word) ? "filled" : "outlined"}
                    icon={found.includes(w.word) ? <EmojiEventsIcon /> : undefined}
                  />
                ))}
                {!puzzle && <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>Start a puzzle to see the word list.</Typography>}
              </Box>
            </Card>

            <Alert severity="info" sx={{ mt: 2, borderRadius: 2 }}>
              Click the first letter, then the last letter of a word. Words run in straight lines in any direction.
            </Alert>
          </Grid>
        </Grid>
      )}

      {tab === 1 && (
        <Card sx={{ p: { xs: 2, md: 3 } }}>
          <Typography sx={{ fontWeight: 800, mb: 2 }}>This week's top players</Typography>
          {(leaderboard?.length ?? 0) === 0 && (
            <Typography sx={{ fontSize: 14, color: "text.secondary" }}>No scores yet this week. Be the first.</Typography>
          )}
          <Stack spacing={1}>
            {(leaderboard ?? []).map((row, i) => (
              <Stack key={row.username} direction="row" alignItems="center" spacing={2}
                sx={{ p: 1.5, borderRadius: 2, bgcolor: i < 3 ? "rgba(91,75,219,0.05)" : "transparent" }}>
                <Typography sx={{ width: 24, fontWeight: 800, color: i < 3 ? "primary.main" : "text.secondary" }}>{i + 1}</Typography>
                <Typography sx={{ flex: 1, fontWeight: 600, fontSize: 14.5 }}>{row.display_name ?? row.username}</Typography>
                <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{row.best_time}s</Typography>
                <Typography sx={{ fontWeight: 800, fontSize: 14.5 }}>{row.best_score}</Typography>
              </Stack>
            ))}
          </Stack>
        </Card>
      )}
    </Box>
  );
}
