import type { ModelConfig, VoiceProviderId } from "../game/types";

export type VoiceExpressiveSupport =
  | "fish-brackets"
  | "eleven-v3-brackets"
  | "punctuation-only"
  | "off";

export interface VoiceExpressiveProfile {
  mode: VoiceExpressiveSupport;
  label: string;
  summary: string;
}

const SCOPED_XML_TAGS =
  "whisper|emphasis|soft|slow|fast|stress|forceful";

const SCOPED_XML_RE = new RegExp(
  `<(${SCOPED_XML_TAGS})\\b[^>]*>([\\s\\S]*?)<\\/\\1>`,
  "gi"
);

const PERFORMANCE_CUE_LIST = [
  "long-break",
  "long break",
  "short pause",
  "short-pause",
  "voice breaking",
  "clears throat",
  "clearing throat",
  "laughing nervously",
  "whispers softly",
  "whisper softly",
  "soft tone",
  "deep breath",
  "heavy sigh",
  "nervous laugh",
  "nervous chuckle",
  "quiet laugh",
  "dry chuckle",
  "dry laugh",
  "bitter laugh",
  "low whisper",
  "pauses",
  "pause",
  "break",
  "laughing",
  "laughs",
  "laugh",
  "chuckling",
  "chuckles",
  "chuckle",
  "sighing",
  "sighs",
  "sigh",
  "gasps",
  "gasp",
  "whispering",
  "whispers",
  "whisper",
  "softly",
  "soft",
  "nervous",
  "sarcastic",
  "angry",
  "sad",
  "sorrowful",
  "excited",
  "tired",
  "shouting",
  "shouts",
  "shout",
  "inhale",
  "exhale",
  "coughing",
  "coughs",
  "cough",
  "gulps",
  "gulp",
  "crying",
  "cry",
  "quietly",
  "quiet",
  "rushed",
  "happy",
  "fearful",
  "frustrated",
  "curious",
  "serious",
  "hesitates",
  "hesitating",
];

const PERFORMANCE_BRACKET_RE = new RegExp(
  `\\[(?:${PERFORMANCE_CUE_LIST.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\]`,
  "gi"
);

const PAUSE_BRACKET_RE =
  /\[(?:long-break|long break|short pause|short-pause|pauses|pause|break)\]/gi;

const FISH_CANONICAL_MAP: Record<string, string> = {
  "long break": "long-break",
  "short pause": "pause",
  "short-pause": "pause",
  pauses: "pause",
  break: "long-break",
  laughs: "laugh",
  laughing: "laugh",
  chuckles: "chuckle",
  chuckling: "chuckle",
  sighs: "sigh",
  sighing: "sigh",
  gasps: "gasp",
  whispers: "whisper",
  whispering: "whisper",
  softly: "soft",
  shouts: "shouting",
  coughs: "cough",
};

const ELEVEN_V3_CANONICAL_MAP: Record<string, string> = {
  laugh: "laughs",
  laughing: "laughs",
  chuckle: "chuckles",
  chuckling: "chuckles",
  sigh: "sighs",
  sighing: "sighs",
  gasp: "gasps",
  whisper: "whispers",
  whispering: "whispers",
  pause: "pauses",
  "short pause": "pauses",
  "short-pause": "pauses",
  "long-break": "pauses",
  "long break": "pauses",
  break: "pauses",
  soft: "softly",
  cough: "coughs",
  gulp: "gulps",
  shout: "shouts",
};

export function getVoiceExpressiveProfile(
  config?: Pick<
    ModelConfig,
    "enableVoiceNarration" | "voiceProvider" | "voiceModel"
  >
): VoiceExpressiveProfile {
  if (
    !config ||
    !config.enableVoiceNarration ||
    config.voiceProvider === "off"
  ) {
    return {
      mode: "off",
      label: "Off",
      summary: "Voice narration is disabled; no voice cues are requested.",
    };
  }

  if (config.voiceProvider === "fish") {
    return {
      mode: "fish-brackets",
      label: "Expressive Tags (Fish Audio)",
      summary:
        "GM directs inline [laugh], [chuckle], [sigh], [gasp], [whisper], [pause], [long-break] — hidden on screen, performed in audio.",
    };
  }

  if (
    config.voiceProvider === "elevenlabs" &&
    /(v3|v4)/i.test(config.voiceModel || "")
  ) {
    return {
      mode: "eleven-v3-brackets",
      label: "Audio Tags (ElevenLabs v3/v4)",
      summary:
        "GM directs inline [laughs], [sighs], [whispers], [gasps], [pauses] — hidden on screen, performed in audio.",
    };
  }

  return {
    mode: "punctuation-only",
    label: "Punctuation Cadence",
    summary:
      "GM paces speech via natural punctuation (— and ...); any voice tags are auto-stripped so they are never read aloud.",
  };
}

export function buildVoicePerformanceDirective(
  config?: Pick<
    ModelConfig,
    "enableVoiceNarration" | "voiceProvider" | "voiceModel"
  >
): string {
  const profile = getVoiceExpressiveProfile(config);
  if (profile.mode === "off") return "";

  if (profile.mode === "fish-brackets" || profile.mode === "eleven-v3-brackets") {
    const engineLabel =
      profile.mode === "fish-brackets"
        ? "Fish Audio S3/S2.1 Pro"
        : "ElevenLabs v3/v4";
    return [
      `LIVE VOICE PERFORMANCE (${engineLabel} active):`,
      `- You may weave 1–2 subtle inline square-bracket performance cues per scene inside dialogue[].text, narration, or innerVoices[].text ONLY where emotionally earned (never spam every sentence).`,
      `- Supported cues: [pause], [long-break], [sigh], [chuckle], [laugh], [gasp], [whisper], [soft], [nervous], [sarcastic], [angry], [sad], [inhale], [exhale], [voice breaking].`,
      `- NEVER place cues inside choices[].label, sceneTitle, memorySummary, character names, or item names.`,
      `- Cues are automatically hidden from on-screen text and compiled specifically for the active voice actor.`,
    ].join("\n");
  }

  return [
    `LIVE VOICE NARRATION ACTIVE:`,
    `- Pace spoken lines and narration naturally with commas, em-dashes (—), and ellipses (...). NEVER emit bracketed stage tags like [laugh] or [sigh].`,
  ].join("\n");
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;:!?])(?!\.)/g, "$1")
    .replace(/([(\u201c"]) +/g, "$1")
    .replace(/ +([)\u201d"])/g, "$1")
    .trim();
}

export function stripVoicePerformanceTags(text: string): string {
  if (!text) return "";
  let out = text;
  // Unwrap paired scoped tags cleanly even if nested.
  let prev = "";
  while (prev !== out) {
    prev = out;
    out = out.replace(SCOPED_XML_RE, "$2");
  }
  out = out.replace(PERFORMANCE_BRACKET_RE, " ");
  return normalizeWhitespace(out);
}

export function compileTextForVoiceProvider(params: {
  text: string;
  provider: VoiceProviderId;
  model: string;
}): string {
  const raw = params.text.trim();
  if (!raw) return "";

  if (params.provider === "fish") {
    const supportsScopedXml = /s3-pro|drama-3/i.test(params.model || "");
    let out = raw;
    if (!supportsScopedXml) {
      let prev = "";
      while (prev !== out) {
        prev = out;
        out = out.replace(SCOPED_XML_RE, (_m, tag: string, inner: string) => {
          return `[${tag.toLowerCase()}] ${inner.trim()}`;
        });
      }
    }
    out = out.replace(PERFORMANCE_BRACKET_RE, (match) => {
      const key = match.slice(1, -1).trim().toLowerCase();
      const mapped = FISH_CANONICAL_MAP[key] ?? key;
      return `[${mapped}]`;
    });
    return normalizeWhitespace(out) || raw;
  }

  if (
    params.provider === "elevenlabs" &&
    /(v3|v4)/i.test(params.model || "")
  ) {
    let out = raw;
    let prev = "";
    while (prev !== out) {
      prev = out;
      out = out.replace(SCOPED_XML_RE, (_m, tag: string, inner: string) => {
        return `[${tag.toLowerCase()}] ${inner.trim()}`;
      });
    }
    out = out.replace(PERFORMANCE_BRACKET_RE, (match) => {
      const key = match.slice(1, -1).trim().toLowerCase();
      const mapped = ELEVEN_V3_CANONICAL_MAP[key] ?? key;
      return `[${mapped}]`;
    });
    return normalizeWhitespace(out) || raw;
  }

  // Non-tag TTS providers (Google Gemini TTS, ElevenLabs v2.5 Flash/Turbo, DeepInfra, Custom)
  const paused = raw.replace(PAUSE_BRACKET_RE, "... ");
  const stripped = stripVoicePerformanceTags(paused)
    .replace(/(?:\.\.\.\s*){2,}/g, "... ")
    .replace(/^\.\.\.\s+/, "")
    .trim();
  return normalizeWhitespace(stripped) || raw;
}
