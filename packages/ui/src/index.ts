/**
 * @createsphere/ui — shared MUI theme + primitives.
 * Web app imports from here so mobile (Expo) can mirror the same tokens later.
 */
import { createTheme, type ThemeOptions } from "@mui/material/styles";

export const createsphereTheme: ThemeOptions = {
  palette: {
    mode: "light",
    primary: { main: "#5b4bdb", dark: "#3f34a8", light: "#8b7ff0" },
    secondary: { main: "#00b8a9", dark: "#00897f" },
    background: { default: "#f6f7fb", paper: "#ffffff" },
    text: { primary: "#1a1d2e", secondary: "#5a6076" },
  },
  shape: { borderRadius: 14 },
  typography: {
    fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    h4: { fontWeight: 800, letterSpacing: "-0.02em" },
    h5: { fontWeight: 700 },
    h6: { fontWeight: 700 },
  },
  components: {
    MuiButton: {
      styleOverrides: { root: { textTransform: "none", fontWeight: 600, borderRadius: 12 } },
    },
    MuiCard: { styleOverrides: { root: { borderRadius: 16, boxShadow: "0 1px 3px rgba(16,24,40,0.06)" } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 600 } } },
  },
};

export const muiTheme = createTheme(createsphereTheme);

export function xpProgressPercent(totalXp: number, nextLevelXp: number | null, currentLevelXp: number): number {
  if (nextLevelXp === null) return 100;
  const span = nextLevelXp - currentLevelXp;
  if (span <= 0) return 100;
  return Math.min(100, Math.max(0, ((totalXp - currentLevelXp) / span) * 100));
}
