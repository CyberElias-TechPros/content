import { useNavigate } from "react-router-dom";
import { Avatar, Box, Card, CardActionArea, Chip, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import FavoriteBorderIcon from "@mui/icons-material/FavoriteBorder";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutline";
import BookmarkBorderIcon from "@mui/icons-material/BookmarkBorder";
import BookmarkIcon from "@mui/icons-material/Bookmark";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useToast } from "../lib/toast";
import MediaGallery from "./MediaGallery";
import type { MediaItem } from "@createsphere/types";

export interface FeedPost {
  id: string;
  post_type: string;
  title: string | null;
  body: string;
  comment_count: number;
  reaction_count: number;
  bookmark_count: number;
  created_at: string;
  community_name: string;
  community_slug: string;
  author_username: string;
  author_name: string | null;
  is_answered?: number;
  media?: MediaItem[];
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function PostCard({ post, bookmarked = false }: { post: FeedPost; bookmarked?: boolean }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const bookmark = useMutation({
    mutationFn: () => api.bookmark("post", post.id) as Promise<{ bookmarked: boolean }>,
    onSuccess: (res) => {
      notify(res.bookmarked ? "Saved to your bookmarks" : "Removed from bookmarks", "success");
      void queryClient.invalidateQueries({ queryKey: ["feed"] });
      void queryClient.invalidateQueries({ queryKey: ["bookmarks"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const preview = post.body.replace(/[#*_>`]/g, "").slice(0, 240);

  return (
    <Card sx={{ mb: 1.5 }}>
      <Box sx={{ p: 2 }}>
        <Stack direction="row" spacing={1.2} alignItems="center" sx={{ mb: 1 }}>
          <Avatar sx={{ width: 34, height: 34, bgcolor: "primary.main", fontSize: 14, fontWeight: 700 }}>
            {(post.author_name ?? post.author_username).slice(0, 1).toUpperCase()}
          </Avatar>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700 }} noWrap>{post.author_name ?? post.author_username}</Typography>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }} noWrap>
              {post.community_name} · {timeAgo(post.created_at)}
            </Typography>
          </Box>
          {post.post_type === "question" && (
            <Chip size="small" label={post.is_answered ? "Answered" : "Question"} color={post.is_answered ? "success" : "default"} sx={{ height: 22, fontSize: 11 }} />
          )}
          {post.post_type === "showcase" && <Chip size="small" label="Showcase" color="secondary" sx={{ height: 22, fontSize: 11 }} />}
        </Stack>

        <CardActionArea onClick={() => navigate(`/post/${post.id}`)} sx={{ borderRadius: 2 }}>
          {post.title && <Typography sx={{ fontWeight: 700, fontSize: 16, mb: 0.5 }}>{post.title}</Typography>}
          <Typography sx={{ fontSize: 14, color: "text.secondary", whiteSpace: "pre-wrap" }}>{preview}{post.body.length > 240 ? "…" : ""}</Typography>
          {/* Attachments render inside the card so a photo post is worth looking at in the feed, not only on
              its detail page. They are lazy: each image is one request against a daily budget. */}
          <MediaGallery media={post.media} />
        </CardActionArea>

        <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 1.5 }}>
          <Tooltip title="Open to react">
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: "text.secondary", cursor: "pointer" }}
              onClick={() => navigate(`/post/${post.id}`)}>
              <FavoriteBorderIcon fontSize="small" />
              <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{post.reaction_count}</Typography>
            </Stack>
          </Tooltip>
          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: "text.secondary", cursor: "pointer" }}
            onClick={() => navigate(`/post/${post.id}`)}>
            <ChatBubbleOutlineIcon fontSize="small" />
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{post.comment_count}</Typography>
          </Stack>
          <Box sx={{ flex: 1 }} />
          <IconButton size="small" onClick={() => bookmark.mutate()} disabled={bookmark.isPending}
            aria-label={bookmarked ? "Remove bookmark" : "Bookmark post"}>
            {bookmarked ? <BookmarkIcon fontSize="small" color="primary" /> : <BookmarkBorderIcon fontSize="small" />}
          </IconButton>
        </Stack>
      </Box>
    </Card>
  );
}
