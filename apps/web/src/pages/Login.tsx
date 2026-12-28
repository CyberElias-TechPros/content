import { useEffect, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate } from "react-router-dom";
import {
  Alert, Box, Button, Card, CircularProgress, Collapse, Container, Divider, Link, Stack,
  TextField, Typography,
} from "@mui/material";
import FingerprintIcon from "@mui/icons-material/Fingerprint";
import KeyIcon from "@mui/icons-material/Key";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { passkeysSupported, signInWithPasskey } from "../lib/passkeys";

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { refresh } = useAuth();
  const [mode, setMode] = useState<"passkey" | "password">("passkey");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"passkey" | "password" | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    const ok = passkeysSupported();
    setSupported(ok);
    if (!ok) setMode("password");
  }, []);

  const from = (location.state as { from?: string } | null)?.from ?? "/home";

  async function passkeySignIn() {
    setBusy("passkey");
    setError(null);
    try {
      await signInWithPasskey(username.trim() || undefined);
      await refresh();
      navigate(from, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function passwordSignIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy("password");
    setError(null);
    try {
      await api.login({ email, password });
      await refresh();
      navigate(from, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default", p: 2 }}>
      <Container maxWidth="xs">
        <Card sx={{ p: 4 }}>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.5 }}>Welcome back</Typography>
          <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>
            Sign in to continue where you left off.
          </Typography>

          {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>{error}</Alert>}

          {mode === "passkey" ? (
            <>
              <TextField
                label="Username (optional)"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                helperText="Leave blank to pick from the passkeys saved on this device."
                fullWidth
                autoComplete="username webauthn"
              />
              <Button
                variant="contained"
                size="large"
                fullWidth
                startIcon={busy === "passkey" ? <CircularProgress size={18} color="inherit" /> : <FingerprintIcon />}
                onClick={passkeySignIn}
                disabled={busy !== null}
                sx={{ py: 1.4, mt: 2 }}
              >
                {busy === "passkey" ? "Waiting for your device…" : "Sign in with a passkey"}
              </Button>
              <Divider sx={{ my: 2.5 }}>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>OR</Typography>
              </Divider>
              <Button fullWidth variant="text" startIcon={<KeyIcon />} size="small" onClick={() => setMode("password")}>
                Use a password
              </Button>
            </>
          ) : (
            <Box component="form" onSubmit={passwordSignIn}>
              <Stack spacing={2}>
                <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                  fullWidth required autoFocus autoComplete="email" />
                <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                  fullWidth required autoComplete="current-password" />
                <Button type="submit" variant="contained" size="large" disabled={busy !== null} sx={{ py: 1.3 }}>
                  {busy === "password" ? "Signing in…" : "Sign in"}
                </Button>
              </Stack>
              <Collapse in={supported}>
                <Button fullWidth variant="text" size="small" startIcon={<FingerprintIcon />}
                  onClick={() => setMode("passkey")} sx={{ mt: 1.5 }}>
                  Sign in with a passkey instead
                </Button>
              </Collapse>
              <Collapse in={!supported}>
                <Alert severity="info" sx={{ mt: 2, borderRadius: 2 }}>
                  This browser cannot use passkeys. Your password still works.
                </Alert>
              </Collapse>
            </Box>
          )}

          <Divider sx={{ my: 2.5 }} />
          <Typography sx={{ fontSize: 13, color: "text.secondary", textAlign: "center" }}>
            Lost your passkey?{" "}
            <Link component={RouterLink} to="/recover" sx={{ fontWeight: 700 }}>Use a recovery code</Link>
          </Typography>

          <Typography sx={{ mt: 2, fontSize: 14, color: "text.secondary", textAlign: "center" }}>
            New here? <Link component={RouterLink} to="/register" sx={{ fontWeight: 700 }}>Create an account</Link>
          </Typography>
        </Card>
      </Container>
    </Box>
  );
}
