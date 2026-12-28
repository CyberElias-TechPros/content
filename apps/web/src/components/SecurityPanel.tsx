import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Divider, Stack, TextField, Typography,
} from "@mui/material";
import FingerprintIcon from "@mui/icons-material/Fingerprint";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import KeyIcon from "@mui/icons-material/Key";
import { api } from "../lib/api";
import { addPasskey, passkeysSupported } from "../lib/passkeys";
import { useToast } from "../lib/toast";

interface PasskeySummary {
  id: string;
  transports: string[];
}

interface PasskeyResponse {
  credentials: PasskeySummary[];
  count: number;
  hasPassword: boolean;
  primaryAuth: string;
}

export default function SecurityPanel() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [showPasswordForm, setShowPasswordForm] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["passkeys"],
    queryFn: () => api.listPasskeys() as Promise<PasskeyResponse>,
  });

  const add = useMutation({
    mutationFn: () => addPasskey(),
    onSuccess: () => {
      notify("Passkey added — you can use it next time you sign in", "success");
      void queryClient.invalidateQueries({ queryKey: ["passkeys"] });
      void queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.removePasskey(id) as Promise<{ remaining: number }>,
    onSuccess: () => {
      notify("Passkey removed", "success");
      void queryClient.invalidateQueries({ queryKey: ["passkeys"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const savePassword = useMutation({
    mutationFn: () => api.setPassword(
      data?.hasPassword ? { password, currentPassword } : { password },
    ) as Promise<unknown>,
    onSuccess: () => {
      notify("Password saved", "success");
      setPassword("");
      setCurrentPassword("");
      setShowPasswordForm(false);
      void queryClient.invalidateQueries({ queryKey: ["passkeys"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const webAuthnReady = passkeysSupported();

  return (
    <Stack spacing={2}>
      <Card sx={{ p: 3 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
          <Box>
            <Typography sx={{ fontWeight: 800, mb: 0.5 }}>Passkeys</Typography>
            <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>
              Sign in with Face ID, Touch ID, Windows Hello or a security key. Nothing to remember.
            </Typography>
          </Box>
          {data && (
            <Chip
              size="small"
              label={data.count > 0 ? `${data.count} registered` : "None yet"}
              color={data.count > 0 ? "success" : "default"}
            />
          )}
        </Stack>

        {isLoading && <CircularProgress size={22} sx={{ mt: 2 }} />}

        {!isLoading && (data?.credentials.length ?? 0) === 0 && (
          <Alert severity="warning" sx={{ mt: 2, borderRadius: 2 }}>
            You have no passkey yet. Adding one makes sign-in faster and safer.
          </Alert>
        )}

        <Stack spacing={1} sx={{ mt: 2 }}>
          {(data?.credentials ?? []).map((credential, i) => (
            <Card key={credential.id} variant="outlined" sx={{ p: 1.75 }}>
              <Stack direction="row" alignItems="center" spacing={1.5}>
                <FingerprintIcon sx={{ color: "primary.main" }} />
                <Box sx={{ flex: 1 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 600 }}>Passkey {i + 1}</Typography>
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                    {credential.transports.length > 0 ? credential.transports.join(", ") : "device"}
                  </Typography>
                </Box>
                <Button
                  size="small"
                  color="error"
                  startIcon={<DeleteOutlineIcon />}
                  onClick={() => remove.mutate(credential.id)}
                  disabled={remove.isPending}
                >
                  Remove
                </Button>
              </Stack>
            </Card>
          ))}
        </Stack>

        <Button
          variant="contained"
          startIcon={add.isPending ? <CircularProgress size={16} color="inherit" /> : <FingerprintIcon />}
          onClick={() => add.mutate()}
          disabled={add.isPending || !webAuthnReady}
          sx={{ mt: 2 }}
        >
          {add.isPending ? "Waiting for your device…" : "Add a passkey"}
        </Button>
        {!webAuthnReady && (
          <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 1 }}>
            This browser does not support passkeys.
          </Typography>
        )}
      </Card>

      <Card sx={{ p: 3 }}>
        <Typography sx={{ fontWeight: 800, mb: 0.5 }}>Password</Typography>
        <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>
          A password is a backup way in. It is optional if you have a passkey, and recommended as a
          second method so you cannot be locked out.
        </Typography>

        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
          <Chip size="small" label={data?.hasPassword ? "Set" : "Not set"} color={data?.hasPassword ? "success" : "default"} />
          {data?.primaryAuth === "passkey" && <Chip size="small" label="Passkey is primary" variant="outlined" />}
        </Stack>

        <Divider sx={{ my: 2 }} />

        {!showPasswordForm ? (
          <Button variant="outlined" startIcon={<KeyIcon />} onClick={() => setShowPasswordForm(true)}>
            {data?.hasPassword ? "Change password" : "Set a password"}
          </Button>
        ) : (
          <Stack spacing={1.5} sx={{ maxWidth: 380 }}>
            {data?.hasPassword && (
              <TextField
                label="Current password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                fullWidth
                autoComplete="current-password"
              />
            )}
            <TextField
              label="New password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              helperText="At least 10 characters, with upper, lower and a number"
              fullWidth
              autoComplete="new-password"
            />
            <Stack direction="row" spacing={1}>
              <Button
                variant="contained"
                onClick={() => savePassword.mutate()}
                disabled={savePassword.isPending || password.length < 10}
              >
                {savePassword.isPending ? <CircularProgress size={16} color="inherit" /> : "Save password"}
              </Button>
              <Button onClick={() => setShowPasswordForm(false)}>Cancel</Button>
            </Stack>
          </Stack>
        )}
      </Card>
    </Stack>
  );
}
