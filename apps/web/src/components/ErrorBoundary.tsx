import { Component, type ErrorInfo, type ReactNode } from "react";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";

/**
 * Catches render errors so a broken component degrades to one screen instead of a blank page.
 *
 * React error boundaries must be class components — there is no hook equivalent for `componentDidCatch`. Two
 * decisions worth explaining:
 *
 * 1. **The stack trace is shown in development only.** In production it goes to the console (and later to Sentry)
 *    but not into the DOM, because a stack trace can disclose file paths and library versions.
 * 2. **Reload is offered before "go home".** Most render failures after a deploy are a stale chunk; a reload fixes
 *    those and costs the member nothing, whereas navigating away loses their place.
 */
interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

const isDev = import.meta.env.DEV;

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // One line, greppable, and the only place a render failure is reported until Sentry is wired.
    console.error("[CreateSphere] render error", error, info.componentStack);
  }

  private reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", p: 3 }}>
        <Paper sx={{ p: 4, maxWidth: 560 }} role="alert" aria-live="assertive">
          <Stack spacing={2}>
            <Typography variant="h5" component="h1">
              Something broke on this screen
            </Typography>
            <Typography color="text.secondary">
              This is a fault in the page, not in your account. Nothing you wrote has been lost — anything
              already saved is still there.
            </Typography>
            {isDev && (
              <Box
                component="pre"
                sx={{
                  p: 2, bgcolor: "action.hover", borderRadius: 1, fontSize: 12,
                  overflow: "auto", maxHeight: 200, m: 0,
                }}
              >
                {error.message}
              </Box>
            )}
            <Stack direction="row" spacing={2}>
              <Button variant="contained" onClick={() => window.location.reload()}>
                Reload the page
              </Button>
              <Button
                onClick={() => {
                  this.reset();
                  window.location.assign("/home");
                }}
              >
                Go to my feed
              </Button>
            </Stack>
          </Stack>
        </Paper>
      </Box>
    );
  }
}
