export const THEMES = {
  Marigold: { bg: "#F4B63F", panel: "#F9CB6E", ink: "#3B1606", muted: "#5E3210" },
  Terracotta: { bg: "#B8431F", panel: "#A63A19", ink: "#FFF3E4", muted: "#FBE6D6" },
  Sunset: { bg: "#F7C9B6", panel: "#FBDCCD", ink: "#A3162E", muted: "#7E2A33" },
  Saffron: { bg: "#FBEBCB", panel: "#FFF5DE", ink: "#B3360B", muted: "#8A4A1E" },
  Burgundy: { bg: "#5C1024", panel: "#4A0B1B", ink: "#FAD58A", muted: "#E9BF8F" },
} as const;

export type ThemeName = keyof typeof THEMES;
export const THEME_NAMES = Object.keys(THEMES) as ThemeName[];
export const DEFAULT_THEME: ThemeName = "Marigold";

export function isTheme(value: string): value is ThemeName {
  return value in THEMES;
}

/** CSS custom properties for a theme, for a `style` attribute. */
export function themeVars(name: string): React.CSSProperties {
  const t = THEMES[isTheme(name) ? name : DEFAULT_THEME];
  return {
    "--bg": t.bg,
    "--panel": t.panel,
    "--ink": t.ink,
    "--muted": t.muted,
  } as React.CSSProperties;
}
