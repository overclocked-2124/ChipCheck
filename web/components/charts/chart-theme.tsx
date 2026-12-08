"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { LicenseInfo } from "@mui/x-license";

// Heatmap is MUI X Pro and radial bars are Premium. Without a key they draw a watermark.
if (process.env.NEXT_PUBLIC_MUI_X_LICENSE_KEY) LicenseInfo.setLicenseKey(process.env.NEXT_PUBLIC_MUI_X_LICENSE_KEY);

// MUI X Charts draw with these. Series colours are BoardUI tokens, so they follow light and dark.
export const C = {
  probe: "var(--color-text-tertiary)",
  fail: "var(--color-text-error-primary)",
  pass: "var(--color-foreground-icon-tertiary)",
  accent: "var(--color-accent-500)",
  muted: "var(--color-text-tertiary)",
  grid: "var(--color-border-button-default)",
  text: "var(--color-text-secondary)",
};

// MUI's palette needs real colours (it mixes them), so the tooltip surfaces are mirrored here.
const themes = {
  light: createTheme({
    palette: { mode: "light", background: { paper: "#ffffff" }, text: { primary: "#0a0a0a", secondary: "#737373" }, divider: "#e5e5e5" },
    typography: { fontFamily: "inherit" },
  }),
  dark: createTheme({
    palette: { mode: "dark", background: { paper: "#16231c" }, text: { primary: "#fafafa", secondary: "#a3a3a3" }, divider: "#2a3a31" },
    typography: { fontFamily: "inherit" },
  }),
};

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
export const useDark = () => useSyncExternalStore(subscribe, () => document.documentElement.classList.contains("dark"), () => false);

export function ChartTheme({ children }: { children: ReactNode }) {
  return <ThemeProvider theme={useDark() ? themes.dark : themes.light}>{children}</ThemeProvider>;
}

// Axis, grid and label styling shared by every MUI chart on the page.
export const chartSx = {
  "& .MuiChartsAxis-line, & .MuiChartsAxis-tick": { stroke: C.grid },
  "& .MuiChartsAxis-tickLabel, & .MuiChartsAxis-label": { fill: C.text },
  "& .MuiChartsGrid-line": { stroke: C.grid, strokeDasharray: "2 4" },
  "& .MuiChartsReferenceLine-line": { stroke: C.muted, strokeDasharray: "4 4" },
  "& .MuiChartsReferenceLine-label": { fill: C.text, fontSize: 11 },
  "& .MuiChartsLegend-label": { color: C.text },
} as const;
