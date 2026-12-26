export const PALETTE = {
  midnightNavy: "#081322",
  deepRoyalBlue: "#101E38",
  panelVelvet: "#0A1527",
  ticketWell: "#060F1D",
  antiqueGold: "#C9A45C",
  brightGold: "#F3D58A",
  darkGold: "#8A6A2C",
  warmIvory: "#FFF5DA",
  mutedSilver: "#A8BDD4",
  emeraldDeep: "#0D3D2E",
  emeraldWax: "#14533F",
  emeraldLight: "#288463",
  celestialBlue: "#79D7FF"
};

const TRACK_THEMES = {
  innovate: {
    key: "innovate",
    icon: "crystal",
    accent: "#2EB872",
    accentBright: "#A7F3D0",
    tintFill: "#0D2B22",
    borderColor: "#2EB872",
    tagLabel: "EMERALD REALM"
  },
  create: {
    key: "create",
    icon: "quill",
    accent: "#A855F7",
    accentBright: "#E9D5FF",
    tintFill: "#21123B",
    borderColor: "#A855F7",
    tagLabel: "ARCANE SCRIPTORIUM"
  },
  automate: {
    key: "automate",
    icon: "gears",
    accent: "#38BDF8",
    accentBright: "#BAE6FD",
    tintFill: "#0C233F",
    borderColor: "#38BDF8",
    tagLabel: "CELESTIAL FOUNDRY"
  },
  beyond: {
    key: "beyond",
    icon: "compass",
    accent: "#F59E0B",
    accentBright: "#FDE68A",
    tintFill: "#2A1E0A",
    borderColor: "#F59E0B",
    tagLabel: "ASTRAL HORIZON"
  },
  fallback: {
    key: "fallback",
    icon: "star",
    accent: "#C9A45C",
    accentBright: "#FFF5DA",
    tintFill: "#121E33",
    borderColor: "#C9A45C",
    tagLabel: "ACADEMY TRACK"
  }
};

/**
 * Resolves a track visual accent theme from any track name without inventing fake tracks.
 */
export function resolveTrackTheme(trackName) {
  const normalized = String(trackName || "").trim().toLowerCase();
  if (normalized.includes("innovate")) return TRACK_THEMES.innovate;
  if (normalized.includes("create")) return TRACK_THEMES.create;
  if (normalized.includes("automate")) return TRACK_THEMES.automate;
  if (normalized.includes("beyond")) return TRACK_THEMES.beyond;
  return TRACK_THEMES.fallback;
}
