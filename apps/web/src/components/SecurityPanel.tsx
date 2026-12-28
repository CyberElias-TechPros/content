import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, Stack, TextField, Tooltip, Typography,
} from "@mui/material";
import FingerprintIcon from "@mui/icons-material/Fingerprint";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import KeyIcon from "@mui/icons-material/Key";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DownloadIcon from "@mui/icons-material/Download";
import DevicesIcon from "@mui/icons-material/Devices";
import { api } from "../lib/api";
import { addPasskey, passkeysSupported } from "../lib/passkeys";
import { useToast } from "../lib/toast";

interface PasskeySummary {
  id: string;
  nickname: string | null;
  deviceType: string | null;
  synced: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
  transports: string[];
}

interface PasskeyResponse {
  credentials: PasskeySummary[];
  count: number;
  hasPassword: boolean;
  primaryAuth: string;
}

function formatDate(iso: string | null): string {
  if (!iso) return "unknown";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export default function SecurityPanel() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [freshCodes, setFreshCodes] = useState<string[] | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["passkeys"],
    queryFn: () => api.listPasskeys() as Promise<PasskeyResponse>,
  });

  const { data: recovery } = useQuery({
    queryKey: ["recovery"],
    queryFn: () => api.recoveryStatus() as Promise<{ unused: number; total: number; generatedAt: string | null }>,
  });

  const add = useMutation({
    mutationFn: () => addPasskey(),
    onSuccess: () => {
      notify("Passkey added — you can use it next time you sign in", "success");
      void queryClient.invalidateQueries({ queryKey: ["passkeys"] });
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

  const generateCodes = useMutation({
    mutationFn: () => api.generateRecoveryCodes() as Promise<{ codes: string[] }>,
    onSuccess: (res) => {
      setFreshCodes(res.codes);
      void queryClient.invalidateQueries({ queryKey: ["recovery"] });
    },
    onError: (e) => notify((e as Error).message, "error"),
  });

  const webAuthnReady = passkeysSupported();
  const syncedCount = (data?.credentials ?? []).filter((c) => c.synced).length;
  const hasRecovery = (recovery?.unused ?? 0) > 0;

  function copyCodes() {
    if (!freshCodes) return;
    void navigator.clipboard.writeText(freshCodes.join("\n"));
    notify("Codes copied — store them somewhere safe", "success");
  }

  function downloadCodes() {
    if (!freshCodes) return;
    const text = [
      "CreateSphere recovery codes",
      `Generated ${new Date().toLocaleString()}`,
      "",
      "Each code works once. Keep them somewhere you will still have if you lose your phone.",
      "",
      ...freshCodes,
    ].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "createsphere-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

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
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                      {credential.nickname ?? `Passkey ${i + 1}`}
                    </Typography>
                    {credential.synced && (
                      <Chip
                        size="small"
                        icon={<DevicesIcon />}
                        label="Synced"
                        color="success"
                        variant="outlined"
                        title="This passkey is stored in your password manager, so it survives losing this device."
                        sx={{ height: 20, fontSize: 10 }}
                      />
                    )}
                  </Stack>
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                    Added {formatDate(credential.createdAt)}
                    {credential.lastUsedAt ? ` · last used ${formatDate(credential.lastUsedAt)}` : " · never used"}
                    {credential.transports.length > 0 ? ` · ${credential.transports.join(", ")}` : ""}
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

        {syncedCount === 0 && (data?.count ?? 0) > 0 && (
          <Alert severity="info" sx={{ mt: 2, borderRadius: 2 }}>
            None of your passkeys are synced to a password manager, so losing this device means
            losing them. Add one on your phone, or generate recovery codes below.
          </Alert>
        )}
      </Card>

      <Card sx={{ p: 3 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
          <Box>
            <Typography sx={{ fontWeight: 800, mb: 0.5 }}>Recovery codes</Typography>
            <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>
              One-time codes that get you back in if you lose every passkey. This is the only
              way back in without a password, so keep them somewhere real.
            </Typography>
          </Box>
          {recovery && (
            <Chip
              size="small"
              label={hasRecovery ? `${recovery.unused} unused` : "Not set up"}
              color={hasRecovery ? "success" : "warning"}
            />
          )}
        </Stack>

        {recovery?.generatedAt && (
          <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 1 }}>
            Last generated {formatDate(recovery.generatedAt)}
            {recovery.unused === 0 && " · all codes used"}
          </Typography>
        )}

        {!hasRecovery && (
          <Alert severity="warning" sx={{ mt: 2, borderRadius: 2 }}>
            Without recovery codes, losing your passkeys means losing this account permanently.
          </Alert>
        )}

        <Button
          variant={hasRecovery ? "outlined" : "contained"}
          startIcon={generateCodes.isPending ? <CircularProgress size={16} color="inherit" /> : <KeyIcon />}
          onClick={() => generateCodes.mutate()}
          disabled={generateCodes.isPending}
          sx={{ mt: 2 }}
        >
          {generateCodes.isPending ? "Generating…" : hasRecovery ? "Generate new codes" : "Generate recovery codes"}
        </Button>
        {hasRecovery && (
          <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 1 }}>
            Generating new codes invalidates every unused code from before.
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

      <Dialog open={Boolean(freshCodes)} onClose={() => setFreshCodes(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Save your recovery codes</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2, borderRadius: 2 }}>
            Each code works once. This is the only time they are shown — store them somewhere you
            will still have if you lose your phone.
          </Alert>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1 }}>
            {(freshCodes ?? []).map((code) => (
              <Box
                key={code}
                sx={{
                  fontFamily: "monospace", fontSize: 14, p: 1.25, borderRadius: 1.5,
                  bgcolor: "#f4f5fa", display: "flex", alignItems: "center", justifyContent: "space-between",
                }}
              >
                {code}
                <Tooltip title="Copy">
                  <IconButton
                    size="small"
                    // The Tooltip above says "Copy" on hover, but a tooltip is not an accessible name: it is
                    // missing for touch and screen-reader users, who never get a hover.
                    aria-label="Copy recovery codes"
                    onClick={() => {
                      void navigator.clipboard.writeText(code);
                      notify("Code copied", "success");
                    }}
                  >
                    <ContentCopyIcon fontSize="inherit" />
                  </IconButton>
                </Tooltip>
              </Box>
            ))}
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button size="small" startIcon={<ContentCopyIcon />} onClick={copyCodes}>Copy all</Button>
            <Button size="small" startIcon={<DownloadIcon />} onClick={downloadCodes}>Download</Button>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="contained" onClick={() => setFreshCodes(null)}>I've saved them</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
