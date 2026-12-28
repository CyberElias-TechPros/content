import { useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Alert, Box, Button, Card, CircularProgress, Container, Link, Stack, Step, StepLabel,
  Stepper, TextField, Typography,
} from "@mui/material";
import FingerprintIcon from "@mui/icons-material/Fingerprint";
import KeyIcon from "@mui/icons-material/Key";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import { addPasskey, passkeysSupported } from "../lib/passkeys";

/**
 * Account recovery. A redeemed code yields a deliberately crippled session that may only
 * install a new credential, so this page is a two-step flow: prove the code, then re-arm
 * the account with a passkey or password.
 */
export default function Recovery() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { refresh } = useAuth();
  const { notify } = useToast();
  const [step, setStep] = useState(0);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [finishing, setFinishing] = useState(false);

  const redeem = useMutation({
    mutationFn: () => api.redeemRecoveryCode({ email, code }) as Promise<{ scope: string }>,
    onSuccess: async () => {
      await refresh();
      setStep(1);
    },
    onError: (e) => setError((e as Error).message),
  });

  const addNewPasskey = useMutation({
    mutationFn: () => addPasskey(),
    onSuccess: async () => {
      notify("New passkey added — you can sign in normally again", "success");
      await refresh();
      await queryClient.invalidateQueries();
      navigate("/home", { replace: true });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  async function setNewPassword() {
    setFinishing(true);
    setError(null);
    try {
      await api.setPassword({ password });
      await refresh();
      await queryClient.invalidateQueries();
      notify("Password set — you can sign in normally again", "success");
      navigate("/home", { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setFinishing(false);
    }
  }

  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default", p: 2 }}>
      <Container maxWidth="sm">
        <Card sx={{ p: { xs: 3, md: 4 } }}>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.5 }}>Recover your account</Typography>
          <Typography sx={{ color: "text.secondary", fontSize: 14, mb: 3 }}>
            Use one of the recovery codes you saved when you created your account.
          </Typography>

          <Stepper activeStep={step} sx={{ mb: 3 }}>
            <Step><StepLabel>Enter a code</StepLabel></Step>
            <Step><StepLabel>Add a new way in</StepLabel></Step>
          </Stepper>

          {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>{error}</Alert>}

          {step === 0 && (
            <Stack spacing={2}>
              <TextField
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                fullWidth
                autoFocus
                autoComplete="email"
              />
              <TextField
                label="Recovery code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="CS-XXXXX-XXXXX-XXXXX"
                helperText="Case and dashes do not matter."
                fullWidth
                slotProps={{ htmlInput: { style: { fontFamily: "monospace", letterSpacing: 1 } } }}
              />
              <Button
                variant="contained"
                size="large"
                onClick={() => { setError(null); redeem.mutate(); }}
                disabled={redeem.isPending || !email || code.replace(/[^A-Z0-9]/gi, "").length < 10}
              >
                {redeem.isPending ? <CircularProgress size={18} color="inherit" /> : "Use this code"}
              </Button>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
                Each code works once. After you are back in, generate a fresh set.
              </Typography>
            </Stack>
          )}

          {step === 1 && (
            <Stack spacing={2.5}>
              <Alert severity="success" sx={{ borderRadius: 2 }}>
                Code accepted. This session is limited to fixing your sign-in — add a passkey or a
                password below to unlock your account.
              </Alert>

              {passkeysSupported() && (
                <Box>
                  <Button
                    variant="contained"
                    size="large"
                    fullWidth
                    startIcon={addNewPasskey.isPending ? <CircularProgress size={18} color="inherit" /> : <FingerprintIcon />}
                    onClick={() => addNewPasskey.mutate()}
                    disabled={addNewPasskey.isPending || finishing}
                  >
                    {addNewPasskey.isPending ? "Waiting for your device…" : "Add a new passkey"}
                  </Button>
                  <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 1, textAlign: "center" }}>
                    Recommended — this is the fastest and safest way back in.
                  </Typography>
                </Box>
              )}

              <Box>
                <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>Or set a password</Typography>
                <Stack spacing={1.5}>
                  <TextField
                    label="New password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    helperText="At least 10 characters, with upper, lower and a number"
                    fullWidth
                    autoComplete="new-password"
                  />
                  <Button
                    variant="outlined"
                    startIcon={finishing ? <CircularProgress size={16} color="inherit" /> : <KeyIcon />}
                    onClick={setNewPassword}
                    disabled={password.length < 10 || finishing || addNewPasskey.isPending}
                  >
                    Set password
                  </Button>
                </Stack>
              </Box>
            </Stack>
          )}

          <Typography sx={{ mt: 3, fontSize: 14, color: "text.secondary", textAlign: "center" }}>
            <Link component={RouterLink} to="/login" sx={{ fontWeight: 700 }}>Back to sign in</Link>
          </Typography>
        </Card>
      </Container>
    </Box>
  );
}
