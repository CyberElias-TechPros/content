import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Avatar, Box, Button, Card, Chip, CircularProgress, Divider, Grid, Skeleton, Stack,
  Tab, Tabs, Typography,
} from "@mui/material";
import PeopleIcon from "@mui/icons-material/People";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import PostCard, { type FeedPost } from "../components/PostCard";

interface Community {
  id: string; name: string; slug: string; description: string | null; visibility: string;
  join_policy: string; member_count: number; post_count: number; rules: string[];
  isMember: boolean; canModerate: boolean; isPrivate?: boolean; owner_username?: string;
  category_name?: string | null;
}

export default function CommunityDetail() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { notify } = useToast();
  const [tab, setTab] = useState(0);

  const { data: community, isLoading } = useQuery({
    queryKey: ["community", slug],
    queryFn: () => api.getCommunity(slug!) as Promise<Community>,
    enabled: Boolean(slug),
  });

  const { data: posts } = useQuery({
    queryKey: ["community", slug, "posts"],
    queryFn: () => api.feed(`?communityId=${community!.id}&limit=20`) as Promise<FeedPost[]>,
    enabled: Boolean(community?.id) && Boolean(community?.isMember || community?.visibility === "public"),
  });

  const { data: members } = useQuery({
    queryKey: ["community", slug, "members"],
    queryFn: () => api.listCommunities(`?limit=1`) as Promise<unknown>,
    enabled: false,
  });
  void members;

  const join = useMutation({
    mutationFn: () => api.joinCommunity(community!.id) as Promise<{ joined: boolean; requiresApproval?: boolean }>,
    onSuccess: (res) => {
      notify(res.joined ? `You joined ${community!.name}` : "Request sent — a moderator will review it", "success");
      void queryClient.invalidateQueries({ queryKey: ["community", slug] });
      void queryClient.invalidateQueries({ queryKey: ["communities"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const leave = useMutation({
    mutationFn: () => api.leaveCommunity(community!.id) as Promise<unknown>,
    onSuccess: () => {
      notify("You left the community", "info");
      void queryClient.invalidateQueries({ queryKey: ["community", slug] });
      void queryClient.invalidateQueries({ queryKey: ["communities"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  if (isLoading) return <Skeleton variant="rounded" height={280} />;
  if (!community) return <Typography>Community not found.</Typography>;

  const isOwner = community.owner_username === me?.username;

  return (
    <Box>
      <Card sx={{ p: { xs: 2.5, md: 3.5 }, mb: 2.5, background: "linear-gradient(135deg, rgba(91,75,219,0.08), rgba(0,184,169,0.06))" }}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2.5} alignItems={{ xs: "flex-start", sm: "center" }}>
          <Avatar sx={{ width: 64, height: 64, bgcolor: "primary.main", fontSize: 26, fontWeight: 800 }}>
            {community.name.slice(0, 1)}
          </Avatar>
          <Box sx={{ flex: 1 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
              <Typography variant="h5" sx={{ fontWeight: 800 }}>{community.name}</Typography>
              {community.visibility === "private" && <Chip size="small" label="Private" />}
              {community.join_policy === "approval" && <Chip size="small" label="Approval" variant="outlined" />}
            </Stack>
            <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
              {community.description ?? "No description yet."}
            </Typography>
            <Stack direction="row" spacing={2} sx={{ mt: 1 }}>
              <Stack direction="row" spacing={0.5} alignItems="center">
                <PeopleIcon fontSize="small" sx={{ color: "text.secondary" }} />
                <Typography sx={{ fontSize: 13, color: "text.secondary", fontWeight: 600 }}>{community.member_count} members</Typography>
              </Stack>
              <Typography sx={{ fontSize: 13, color: "text.secondary", fontWeight: 600 }}>{community.post_count} posts</Typography>
              {community.category_name && <Chip size="small" label={community.category_name} sx={{ height: 22, fontSize: 11 }} />}
            </Stack>
          </Box>
          <Stack direction="row" spacing={1}>
            {community.isMember ? (
              <>
                <Button variant="contained" onClick={() => navigate("/home")}>Post</Button>
                {!isOwner && <Button variant="text" onClick={() => leave.mutate()} disabled={leave.isPending}>Leave</Button>}
              </>
            ) : (
              <Button variant="contained" onClick={() => join.mutate()} disabled={join.isPending}>
                {join.isPending ? <CircularProgress size={18} color="inherit" /> : community.join_policy === "open" ? "Join" : "Request to join"}
              </Button>
            )}
          </Stack>
        </Stack>
      </Card>

      {community.isPrivate && !community.isMember ? (
        <Card sx={{ p: 4, textAlign: "center" }}>
          <Typography sx={{ fontWeight: 700, mb: 1 }}>This is a private community</Typography>
          <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
            {community.join_policy === "invite_only"
              ? "Membership is by invitation. Ask a current member for an invite."
              : "Request to join and a moderator will review your request."}
          </Typography>
        </Card>
      ) : (
        <Grid container spacing={2.5}>
          <Grid item xs={12} md={8}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2, minHeight: 36 }}>
              <Tab label="Posts" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
              <Tab label="Rules" sx={{ minHeight: 36, textTransform: "none", fontWeight: 700 }} />
            </Tabs>

            {tab === 0 && (posts?.length ?? 0) === 0 && (
              <Card sx={{ p: 4, textAlign: "center" }}>
                <Typography sx={{ fontWeight: 700, mb: 1 }}>No posts yet</Typography>
                <Typography sx={{ fontSize: 14, color: "text.secondary" }}>Be the first to start a conversation.</Typography>
              </Card>
            )}
            {tab === 0 && posts?.map((p) => <PostCard key={p.id} post={p} />)}

            {tab === 1 && (
              <Card sx={{ p: 3 }}>
                <Typography sx={{ fontWeight: 800, mb: 1.5 }}>Community rules</Typography>
                {community.rules.length === 0 ? (
                  <Typography sx={{ fontSize: 14, color: "text.secondary" }}>No rules set yet. Default platform guidelines apply.</Typography>
                ) : (
                  <Stack spacing={1}>
                    {community.rules.map((rule, i) => (
                      <Stack direction="row" spacing={1.5} key={`${rule}-${i}`}>
                        <Chip size="small" label={i + 1} sx={{ height: 22, minWidth: 22 }} />
                        <Typography sx={{ fontSize: 14 }}>{rule}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Card>
            )}
          </Grid>

          <Grid item xs={12} md={4}>
            <Card sx={{ p: 2.5 }}>
              <Typography sx={{ fontWeight: 800, fontSize: 15, mb: 1.5 }}>Community info</Typography>
              <Stack spacing={1.2}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>Visibility</Typography>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 600, textTransform: "capitalize" }}>{community.visibility}</Typography>
                </Stack>
                <Stack direction="row" justifyContent="space-between">
                  <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>Join policy</Typography>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 600, textTransform: "capitalize" }}>{community.join_policy.replace("_", " ")}</Typography>
                </Stack>
                <Stack direction="row" justifyContent="space-between">
                  <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>Members</Typography>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>{community.member_count}</Typography>
                </Stack>
              </Stack>
              {community.canModerate && (
                <>
                  <Divider sx={{ my: 2 }} />
                  <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>Moderator tools</Typography>
                  <Stack spacing={1}>
                    <Button size="small" variant="outlined" onClick={() => navigate("/admin")}>Open moderation queue</Button>
                  </Stack>
                </>
              )}
            </Card>
          </Grid>
        </Grid>
      )}
    </Box>
  );
}
