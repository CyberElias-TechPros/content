import { useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { Alert, Box, Button, Card, Container, Link, Stack, TextField, Typography } from "@mui/material";
import { registerSchema } from "@createsphere/validation";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

export default function Register() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [form, setForm] = useState({ email: "", username: "", password: "", displayName: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function update(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setServerError(null);

    // Client-side validation is UX only; the API re-validates and is authoritative.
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
          <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>One account connects every part of CreateSphere.</Typography>
          <Box component="form" onSubmit={submit} noValidate>
            <Stack spacing={2}>
              {serverError && <Alert severity="error" sx={{ borderRadius: 2 }}>{serverError}</Alert>}
              <TextField label="Email" type="email" value={form.email} onChange={(e) => update("email", e.target.value)}
                error={Boolean(errors.email)} helperText={errors.email} fullWidth required autoComplete="email" />
              <TextField label="Username" value={form.username} onChange={(e) => update("username", e.target.value.toLowerCase())}
                error={Boolean(errors.username)} helperText={errors.username ?? "Lowercase letters, numbers, underscores"}
                fullWidth required autoComplete="username" />
              <TextField label="Display name (optional)" value={form.displayName} onChange={(e) => update("displayName", e.target.value)} fullWidth />
              <TextField label="Password" type="password" value={form.password} onChange={(e) => update("password", e.target.value)}
                error={Boolean(errors.password)} helperText={errors.password ?? "At least 10 characters, with upper, lower and a number"}
                fullWidth required autoComplete="new-password" />
              <Button type="submit" variant="contained" size="large" disabled={busy} sx={{ py: 1.3 }}>
                {busy ? "Creating account…" : "Create account"}
              </Button>
            </Stack>
          </Box>
          <Typography sx={{ mt: 3, fontSize: 14, color: "text.secondary", textAlign: "center" }}>
            Already have an account? <Link component={RouterLink} to="/login" sx={{ fontWeight: 700 }}>Sign in</Link>
          </Typography>
        </Card>
      </Container>
    </Box>
  );
}
