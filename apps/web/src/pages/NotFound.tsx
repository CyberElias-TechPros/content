import { Link as RouterLink, useLocation } from "react-router-dom";
import { Box, Button, Stack, Typography } from "@mui/material";
import { useAuth } from "../lib/auth";

/**
 * A real 404.
 *
 * The previous catch-all silently redirected to `/`, which is worse than an error page: a mistyped link looked
 * like a successful redirect, and a member who followed a stale share link had no way to tell that the thing
 * they wanted no longer exists. Saying "this does not exist" is more respectful than pretending.
 */
export default function NotFound() {
  const { pathname } = useLocation();
  const { me } = useAuth();

  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", p: 3, textAlign: "center" }}>
      <Stack spacing={2} alignItems="center" sx={{ maxWidth: 520 }}>
        <Typography variant="overline" color="text.secondary">
          404
        </Typography>
        <Typography variant="h4" component="h1">
          That page does not exist
        </Typography>
        <Typography color="text.secondary">
          {pathname === "/" ? "Nothing here yet." : <>There is nothing at <code>{pathname}</code>.</>} The link may
          be old, or the thing it pointed to may have been removed by its author.
        </Typography>
        <Stack direction="row" spacing={2}>
          <Button component={RouterLink} to={me ? "/home" : "/"} variant="contained">
            {me ? "Go to my feed" : "Go to the front page"}
          </Button>
          {me && (
            <Button component={RouterLink} to="/community">
              Browse communities
            </Button>
          )}
        </Stack>
      </Stack>
    </Box>
  );
}
