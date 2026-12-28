import { useEffect, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import {
  Alert, Box, Button, Card, CircularProgress, Collapse, Container, Divider, Link, Stack,
  TextField, Typography,
} from "@mui/material";
import FingerprintIcon from "@mui/icons-material/Fingerprint";
import KeyIcon from "@mui/icons-material/Key";
import { registerSchema } from "@createsphere/validation";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { hasPlatformAuthenticator, passkeysSupported, signUpWithPasskey } from "../lib/passkeys";

export default function Register() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [usePassword, setUsePassword] = useState(false);
  const [form, setForm] = useState({ email: "", username: "", password: "", displayName: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [support, setSupport] = useState<{ webauthn: boolean; platform: boolean }>({ webauthn: false, platform: false });

  useEffect(() => {
    const webauthn = passkeysSupported();
    setSupport({ webauthn, platform: false });
    if (webauthn) {
      void hasPlatformAuthenticator().then((platform) => setSupport({ webauthn, platform }));
      // If the device has no built-in authenticator, password is the kinder default.
    } else {
      setUsePassword(true);
    }
  }, []);

  const identity = registerSchema.pick({ email: true, username: true }).safeParse({
    email: form.email,
    username: form.username.toLowerCase(),
  });

  const identityOk = identity.success && (form.displayName.length === 0 || form.displayName.length <= 80);

  function update(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function submitPasskey() {
    setServerError(null);
    setErrors({});
    if (!identity.success) {
      const flat: Record<string, string> = {};
      for (const issue of identity.error.issues) flat[String(issue.path[0])] = issue.message;
      setErrors(flat);
      return;
    }
    setBusy(true);
    try {
      await signUpWithPasskey({
        email: form.email,
        username: form.username.toLowerCase(),
        displayName: form.displayName || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        locale: navigator.language.slice(0, 2) || "en",
      });
      await refresh();
      navigate("/onboarding", { replace: true });
    } catch (err) {
      setServerError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setServerError(null);

    const parsed = registerSchema.safeParse({
      email: form.email,
      username: form.username.toLowerCase(),
      password: form.password,
      displayName: form.displayName || undefined,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      locale: navigator.language.slice(0, 2) || "en",
    });
    if (!parsed.success) {
      const flat: Record<string, string> = {};
      for (const issue of parsed.error.issues) flat[String(issue.path[0])] = issue.message;
      setErrors(flat);
      return;
    }

    setBusy(true);
    try {
      await api.register(parsed.data);
      await refresh();
      navigate("/onboarding", { replace: true });
    } catch (err) {
      setServerError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default", p: 2 }}>
      <Container maxWidth="xs">
        <Card sx={{ p: 4 }}>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.5 }}>Create your account</Typography>
          <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>
            One account connects every part of CreateSphere.
          </Typography>

          {serverError && <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>{serverError}</Alert>}

          <Stack spacing={2}>
            <TextField label="Email" type="email" value={form.email} onChange={(e) => update("email", e.target.value)}
              error={Boolean(errors.email)} helperText={errors.email} fullWidth required autoComplete="email" />
            <TextField label="Username" value={form.username} onChange={(e) => update("username", e.target.value.toLowerCase())}
              error={Boolean(errors.username)} helperText={errors.username ?? "Lowercase letters, numbers, underscores"}
              fullWidth required autoComplete="username" />
            <TextField label="Display name (optional)" value={form.displayName}
              onChange={(e) => update("displayName", e.target.value)} fullWidth />
          </Stack>

          {!usePassword ? (
            <>
              <Button
                variant="contained"
                size="large"
                fullWidth
                startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <FingerprintIcon />}
                onClick={submitPasskey}
                disabled={busy || !identityOk}
                sx={{ py: 1.4, mt: 3 }}
              >
                {busy ? "Waiting for your device…" : "Create account with a passkey"}
              </Button>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 1.5, textAlign: "center" }}>
                {support.platform
                  ? "Uses Face ID, Touch ID, Windows Hello or your device screen lock. Nothing to remember, nothing to leak."
                  : "Use your phone, a security key, or your device's screen lock. Nothing to remember."}
              </Typography>
              <Divider sx={{ my: 2.5 }}>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>OR</Typography>
              </Divider>
              <Button fullWidth variant="text" startIcon={<KeyIcon />} onClick={() => setUsePassword(true)} size="small">
                Use a password instead
              </Button>
            </>
          ) : (
            <Box component="form" onSubmit={submitPassword} noValidate>
              <TextField
                label="Password"
                type="password"
                value={form.password}
                onChange={(e) => update("password", e.target.value)}
                error={Boolean(errors.password)}
                helperText={errors.password ?? "At least 10 characters, with upper, lower and a number"}
                fullWidth
                required
                autoComplete="new-password"
                sx={{ mt: 2 }}
              />
              <Button type="submit" variant="contained" size="large" fullWidth disabled={busy} sx={{ py: 1.4, mt: 2 }}>
                {busy ? "Creating account…" : "Create account"}
              </Button>
              {support.webauthn && (
                <Button fullWidth variant="text" size="small" startIcon={<FingerprintIcon />}
                  onClick={() => setUsePassword(false)} sx={{ mt: 1.5 }}>
                  Use a passkey instead
                </Button>
              )}
              <Collapse in={!support.webauthn}>
                <Alert severity="info" sx={{ mt: 2, borderRadius: 2 }}>
                  This browser does not support passkeys, so a password is required. You can add a
                  passkey later from your profile.
                </Alert>
              </Collapse>
            </Box>
          )}

          <Typography sx={{ mt: 3, fontSize: 14, color: "text.secondary", textAlign: "center" }}>
            Already have an account? <Link component={RouterLink} to="/login" sx={{ fontWeight: 700 }}>Sign in</Link>
          </Typography>
        </Card>
      </Container>
    </Box>
  );
}
