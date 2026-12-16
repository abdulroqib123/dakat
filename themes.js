// DakAt settings: color themes + shape styles + primary color.
// Loaded by the popup, the background worker, and every page (content script).
// Keys can't collide with hostname keys because hostnames never start with "__".
const THEME_KEY = "__theme";
const STYLE_KEY = "__style";
const PRIMARY_KEY = "__primary"; // null/absent = follow the theme's accent
const DEFAULT_THEME = "classic";
const DEFAULT_STYLE = "default";
const DEFAULT_PRIMARY = "#0078ff";

// core: 7 base colors, the rest are derived in themeVars()
const THEMES = {
  classic:  { name: "Classic",  preview: ["#000000", "#7fb4ff"], core: null },
  midnight: { name: "Midnight", preview: ["#0f1115", "#6ea8fe"], core: { base: "#0f1115", raised: "#171a21", sidebar: "#1c2029", text: "#e6e8ec", border: "#2a2f3a", link: "#6ea8fe", focus: "#3b82f6" } },
  warm:     { name: "Warm",     preview: ["#1b1612", "#e8a35c"], core: { base: "#1b1612", raised: "#241d17", sidebar: "#2b221b", text: "#efe6da", border: "#3a2f26", link: "#e8a35c", focus: "#d9822b" } },
  forest:   { name: "Forest",   preview: ["#0f1512", "#5fd38d"], core: { base: "#0f1512", raised: "#161e1a", sidebar: "#1b2621", text: "#e2ece6", border: "#25332b", link: "#5fd38d", focus: "#2fb36a" } },
  nord:     { name: "Nord",     preview: ["#2e3440", "#88c0d0"], core: { base: "#2e3440", raised: "#3b4252", sidebar: "#434c5e", text: "#eceff4", border: "#4c566a", link: "#88c0d0", focus: "#81a1c1" } }
};

// Styles change shape and feel, independent of the color theme.
// Every var here must also exist with a default value in dark.css :root.
const STYLES = {
  default: {
    name: "Default",
    hint: "Clean and familiar",
    vars: {}
  },
  playful: {
    name: "Playful",
    hint: "Pill buttons, big corners, bouncy",
    vars: {
      "--radius-btn": "999px",
      "--radius-input": "14px",
      "--radius-surface": "22px",
      "--radius-base": "16px",
      "--border-width-btn": "2px",
      "--shadow-btn": "0 4px 0 color-mix(in srgb, var(--color-primary) 55%, black)",
      "--shadow-surface": "0 20px 44px rgba(0, 0, 0, 0.5)",
      "--btn-hover-transform": "translateY(-2px) scale(1.02)",
      "--btn-active-transform": "translateY(2px) scale(0.98)"
    }
  },
  minimal: {
    name: "Minimal",
    hint: "Flat, quiet, no shadows",
    vars: {
      "--radius-btn": "4px",
      "--radius-input": "4px",
      "--radius-surface": "6px",
      "--radius-base": "4px",
      "--border-width-btn": "1px",
      "--shadow-btn": "none",
      "--shadow-surface": "0 8px 24px rgba(0, 0, 0, 0.4)",
      "--btn-hover-transform": "none",
      "--btn-active-transform": "none"
    }
  },
  sharp: {
    name: "Sharp",
    hint: "Square corners, bold offset shadows",
    vars: {
      "--radius-btn": "0px",
      "--radius-input": "0px",
      "--radius-surface": "0px",
      "--radius-base": "0px",
      "--border-width-btn": "2px",
      "--shadow-btn": "4px 4px 0 var(--color-primary)",
      "--shadow-surface": "8px 8px 0 rgba(0, 0, 0, 0.55)",
      "--btn-hover-transform": "translate(-1px, -1px)",
      "--btn-active-transform": "translate(2px, 2px)"
    }
  },
  glass: {
    name: "Glass",
    hint: "Frosted, translucent surfaces",
    vars: {
      "--radius-btn": "12px",
      "--radius-input": "12px",
      "--radius-surface": "18px",
      "--radius-base": "14px",
      "--bg-elevated": "color-mix(in srgb, var(--bg-raised) 72%, transparent)",
      "--bg-input": "color-mix(in srgb, var(--bg-raised) 60%, transparent)",
      "--bg-btn": "color-mix(in srgb, var(--bg-raised) 60%, transparent)",
      "--surface-blur": "blur(16px) saturate(1.5)",
      "--shadow-surface": "0 18px 44px rgba(0, 0, 0, 0.45)",
      "--btn-hover-transform": "translateY(-1px)",
      "--btn-active-transform": "scale(0.98)"
    }
  },
  neon: {
    name: "Neon",
    hint: "Glowing primary color everywhere",
    vars: {
      "--radius-btn": "10px",
      "--radius-input": "10px",
      "--radius-surface": "14px",
      "--radius-base": "12px",
      "--border-btn": "color-mix(in srgb, var(--color-primary) 65%, transparent)",
      "--border-btn-hover": "var(--color-primary)",
      "--shadow-btn": "0 0 14px color-mix(in srgb, var(--color-primary) 55%, transparent)",
      "--shadow-surface": "0 0 32px color-mix(in srgb, var(--color-primary) 35%, transparent), 0 18px 44px rgba(0, 0, 0, 0.5)",
      "--btn-hover-transform": "translateY(-1px)",
      "--btn-active-transform": "scale(0.97)"
    }
  }
};

const PRIMARY_PRESETS = [
  "#0078ff", "#7c3aed", "#db2777", "#dc2626",
  "#ea580c", "#16a34a", "#0d9488", "#eab308"
];

function isValidHex(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

// Black or white text, whichever reads better on this background.
function contrastText(hex) {
  const n = parseInt(hex.slice(1), 16);
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const luminance =
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255);
  return luminance > 0.35 ? "#111111" : "#ffffff";
}

function primaryVars(hex) {
  const mix = (a, pct, b) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
  return {
    "--color-primary": hex,
    "--color-primary-hover": mix(hex, 85, "white"),
    "--color-primary-active": mix(hex, 85, "black"),
    "--color-primary-text": contrastText(hex),
    "--color-focus": hex,
    "--color-link": mix(hex, 75, "white")
  };
}

function themeVars(c) {
  const mix = (a, pct, b) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
  return {
    "--bg-base": c.base,
    "--bg-raised": c.raised,
    "--bg-elevated": c.raised,
    "--bg-sidebar": c.sidebar,
    "--bg-input": c.raised,
    "--bg-btn": c.raised,
    "--bg-btn-hover": mix(c.raised, 85, "white"),
    "--bg-btn-active": mix(c.raised, 85, "black"),
    "--text-primary": c.text,
    "--text-input": mix(c.text, 90, "white"),
    "--border-default": c.border,
    "--border-input": mix(c.border, 80, "white"),
    "--border-btn": c.border,
    "--border-btn-hover": mix(c.border, 85, "white"),
    "--border-btn-active": mix(c.border, 70, "white"),
    // A theme's accent doubles as its primary color until the user picks one,
    // but the theme keeps its own link color.
    ...primaryVars(c.focus),
    "--color-link": c.link
  };
}

const THEME_VAR_NAMES = Object.keys(themeVars(THEMES.midnight.core));

// Normalize whatever is in storage into a complete settings object.
function normalizeSettings(data = {}) {
  return {
    theme: THEMES[data[THEME_KEY]] ? data[THEME_KEY] : DEFAULT_THEME,
    style: STYLES[data[STYLE_KEY]] ? data[STYLE_KEY] : DEFAULT_STYLE,
    primary: isValidHex(data[PRIMARY_KEY]) ? data[PRIMARY_KEY] : null
  };
}

// The accent actually in effect (user's pick, else the theme's).
function effectivePrimary(settings) {
  if (settings.primary) return settings.primary;
  const core = (THEMES[settings.theme] || THEMES[DEFAULT_THEME]).core;
  return core ? core.focus : DEFAULT_PRIMARY;
}

// Builds one :root rule for insertCSS. Order matters: theme, then style
// (glass/neon reference theme vars), then the user's primary on top.
// Always returns a rule, so removeCSS can rely on the exact same string.
function settingsCss(settings) {
  const { theme, style, primary } = normalizeSettings({
    [THEME_KEY]: settings.theme,
    [STYLE_KEY]: settings.style,
    [PRIMARY_KEY]: settings.primary
  });
  const core = THEMES[theme].core;
  const vars = {
    ...(core ? themeVars(core) : {}),
    ...STYLES[style].vars,
    ...(primary ? primaryVars(primary) : {})
  };
  if (!Object.keys(vars).length) vars["--color-primary"] = DEFAULT_PRIMARY;
  const body = Object.entries(vars)
    .map(([k, v]) => `${k}:${v} !important;`)
    .join("");
  return `:root{${body}}`;
}
