import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Alert, Slide, Snackbar } from "@mui/material";

type Severity = "success" | "error" | "info" | "warning";
interface ToastState { message: string; severity: Severity; xp?: number }

const ToastContext = createContext<{ notify: (message: string, severity?: Severity, xp?: number) => void }>({
  notify: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((message: string, severity: Severity = "info", xp?: number) => {
    setToast({ message, severity, xp });
  }, []);

  const value = useMemo(() => ({ notify }), [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={4200}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        TransitionComponent={(props) => <Slide {...props} direction="up" />}
      >
        <Alert
          severity={toast?.severity ?? "info"}
          variant="filled"
          onClose={() => setToast(null)}
          sx={{ borderRadius: 2, fontWeight: 600 }}
        >
          {toast?.message}
          {toast?.xp ? ` +${toast.xp} XP` : ""}
        </Alert>
      </Snackbar>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
