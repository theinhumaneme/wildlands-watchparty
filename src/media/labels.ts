/** Language codes that MKV files use and browsers don't know. */
const OLD_CODES: Record<string, string> = {
  alb: "sq",
  arm: "hy",
  baq: "eu",
  bur: "my",
  chi: "zh",
  cze: "cs",
  dut: "nl",
  fre: "fr",
  geo: "ka",
  ger: "de",
  gre: "el",
  ice: "is",
  mac: "mk",
  may: "ms",
  per: "fa",
  rum: "ro",
  slo: "sk",
  tib: "bo",
  wel: "cy",
};

const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/** Describes a track, for example "English, Commentary (AAC stereo)". `id` is its place in the list. */
export function trackLabel(id: number, language: string, name: string | null, format: string): string {
  const parts = [languageName(language), name?.trim()].filter(Boolean);
  return `${parts.join(", ") || `Track ${id + 1}`} (${format})`.slice(0, 300);
}

function languageName(code: string): string | undefined {
  if (code === "und" || code === "") {
    return undefined;
  }
  try {
    return names.of(OLD_CODES[code] ?? code) ?? code;
  } catch {
    return code; // Not a language code at all
  }
}
