import { useState } from "react";
import { Link as RouterLink, useLocation, useNavigate } from "react-router-dom";
import { Alert, Box, Button, Card, Container, Link, Stack, TextField, Typography } from "@mui/material";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { refresh } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login({ email, password });
      await refresh();
      const from = (location.state as { from?: string } | null)?.from ?? "/home";
      navigate(from, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default", p: 2 }}>
      <Container maxWidth="xs">
        <Card sx={{ p: 4 }}>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.5 }}>Welcome back</Typography>
          <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>Sign in to continue where you left off.</Typography>
          <Box component="form" onSubmit={submit}>
            <Stack spacing={2}>
              {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}
              <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} fullWidth required autoFocus autoComplete="email" />
              <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} fullWidth required autoComplete="current-password" />
              <Button type="submit" variant="contained" size="large" disabled={busy} sx={{ py: 1.3 }}>
                {busy ? "Signing in…" : "Sign in"}
              </Button>
            </Stack>
          </Box>
          <Typography sx={{ mt: 3, fontSize: 14, color: "text.secondary", textAlign: "center" }}>
            New here? <Link component={RouterLink} to="/register" sx={{ fontWeight: 700 }}>Create an account</Link>
          </Typography>
        </Card>
      </Container>
    </Box>
  );
}
