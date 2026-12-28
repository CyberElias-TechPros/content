import { useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Box, Card, Chip, Skeleton, Stack, Tab, Tabs, TextField, Typography } from "@mui/material";
import { api, errorMessage } from "../lib/api";
import PageHeader from "../components/PageHeader";
import { usePageMeta } from "../lib/meta";

interface PostHit { id: string; title: string | null; body: string; community_name: string; community_slug: string }
interface NamedHit { id: string; title?: string; name?: string; slug: string; description: string | null }
interface SearchResponse {
  query: string;
  method: string;
  results: { posts: PostHit[]; communities: NamedHit[]; resources: NamedHit[]; courses: NamedHit[] };
  total: number;
}

/**
 * Search results.
 *
 * The search itself runs server-side on every keystroke pause rather than filtering a cached list client-side,
 * because the API is the only place that knows what a member is allowed to see — a client-side filter over a
 * fetched list would either leak private posts or show nothing from communities the member has not joined.
 *
 * The tab labels carry counts so an empty tab does not look like a failed search.
 */
export default function Search() {
  const [params, setParams] = useSearchParams();
  const initial = params.get("q") ?? "";
  const [input, setInput] = useState(initial);
  const [debounced, setDebounced] = useState(initial);
  const [tab, setTab] = useState("all");

  // Debounced so typing "community" is one request, not nine.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(input.trim()), 350);
    return () => clearTimeout(t);
  }, [input]);

  useEffect(() => {
    if (debounced.length >= 2) setParams({ q: debounced }, { replace: true });
  }, [debounced, setParams]);

  usePageMeta(debounced.length >= 2 ? `Search: ${debounced}` : "Search", null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => api.search(debounced) as Promise<SearchResponse>,
    enabled: debounced.length >= 2,
  });

  const counts = useMemo(() => ({
    posts: data?.results.posts.length ?? 0,
    communities: data?.results.communities.length ?? 0,
    resources: data?.results.resources.length ?? 0,
    courses: data?.results.courses.length ?? 0,
  }), [data]);

  const show = (key: "posts" | "communities" | "resources" | "courses") => tab === "all" || tab === key;

  return (
    <Box>
      <PageHeader title="Search" subtitle="Find posts, communities, courses and resources." />

      <TextField
        autoFocus
        fullWidth
        placeholder="Search CreateSphere…"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        inputProps={{ "aria-label": "Search CreateSphere" }}
        sx={{ mb: 2 }}
      />

      {debounced.length > 0 && debounced.length < 2 && (
        <Alert severity="info">Type at least two characters.</Alert>
      )}
      {error && <Alert severity="error">{errorMessage(error)}</Alert>}

      {isLoading && <Skeleton variant="rounded" height={180} />}

      {data && (
        <>
          <Tabs value={tab} onChange={(_, v) => setTab(v as string)} sx={{ mb: 2, minHeight: 36 }} variant="scrollable">
            <Tab value="all" label={`All (${data.total})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
            <Tab value="posts" label={`Posts (${counts.posts})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
            <Tab value="communities" label={`Communities (${counts.communities})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
            <Tab value="courses" label={`Courses (${counts.courses})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
            <Tab value="resources" label={`Resources (${counts.resources})`} sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
          </Tabs>

          {data.total === 0 && (
            <Card sx={{ p: 4, textAlign: "center" }}>
              <Typography sx={{ fontWeight: 700 }}>Nothing matched “{data.query}”</Typography>
              <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
                Search looks at titles and descriptions, so try a shorter or more general word.
              </Typography>
            </Card>
          )}

          <Stack spacing={2}>
            {show("posts") && data.results.posts.map((p) => (
              <Card key={p.id} sx={{ p: 2 }}>
                <Stack spacing={0.5}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Chip size="small" label={p.community_name} />
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>post</Typography>
                  </Stack>
                  <Typography
                    component={RouterLink}
                    to={`/post/${p.id}`}
                    sx={{ fontWeight: 700, color: "inherit", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
                  >
                    {p.title ?? p.body.slice(0, 80)}
                  </Typography>
                  <Typography sx={{ fontSize: 14, color: "text.secondary" }}>{p.body}</Typography>
                </Stack>
              </Card>
            ))}

            {show("communities") && data.results.communities.map((c) => (
              <Card key={c.id} sx={{ p: 2 }}>
                <Stack spacing={0.5}>
                  <Chip size="small" label="community" sx={{ alignSelf: "flex-start" }} />
                  <Typography
                    component={RouterLink}
                    to={`/community/${c.slug}`}
                    sx={{ fontWeight: 700, color: "inherit", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
                  >
                    {c.name}
                  </Typography>
                  {c.description && <Typography sx={{ fontSize: 14, color: "text.secondary" }}>{c.description}</Typography>}
                </Stack>
              </Card>
            ))}

            {show("courses") && data.results.courses.map((c) => (
              <Card key={c.id} sx={{ p: 2 }}>
                <Stack spacing={0.5}>
                  <Chip size="small" label="course" sx={{ alignSelf: "flex-start" }} />
                  <Typography
                    component={RouterLink}
                    to={`/learn/${c.slug}`}
                    sx={{ fontWeight: 700, color: "inherit", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
                  >
                    {c.title}
                  </Typography>
                  {c.description && <Typography sx={{ fontSize: 14, color: "text.secondary" }}>{c.description}</Typography>}
                </Stack>
              </Card>
            ))}

            {show("resources") && data.results.resources.map((r) => (
              <Card key={r.id} sx={{ p: 2 }}>
                <Stack spacing={0.5}>
                  <Chip size="small" label="resource" sx={{ alignSelf: "flex-start" }} />
                  <Typography
                    component={RouterLink}
                    to="/resources"
                    sx={{ fontWeight: 700, color: "inherit", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
                  >
                    {r.title}
                  </Typography>
                  {r.description && <Typography sx={{ fontSize: 14, color: "text.secondary" }}>{r.description}</Typography>}
                </Stack>
              </Card>
            ))}
          </Stack>
        </>
      )}
    </Box>
  );
}
