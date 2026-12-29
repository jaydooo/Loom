import type { CustomVoiceInput, Story, StoryVoice } from "./types";

export const VOICE_PALETTE = [
  "#5cb6d4",
  "#a578d6",
  "#d05147",
  "#d9a952",
  "#7f9468",
  "#d47aa6",
  "#e0864b",
  "#73a89e",
] as const;

export const CLASSIC_DEFAULT_VOICES: StoryVoice[] = [
  {
    id: "insight",
    name: "Insight",
    persona:
      "Reads clues, patterns, tells, and contradictions hidden beneath the surface.",
    color: "#5cb6d4",
    startingLevel: 5,
    visualPrompt:
      "fractured geometric human profile pierced by brass compass arcs, translucent prisms, and glowing cyan constellation lines emerging from dark obsidian paint",
  },
  {
    id: "psyche",
    name: "Psyche",
    persona:
      "Catches subtext, grief, longing, and the unspoken weight behind a glance.",
    color: "#a578d6",
    startingLevel: 5,
    visualPrompt:
      "spectral human silhouette dissolving into twilight violet ink, pale nocturnal moths, and lunar halo ripples against deep charcoal ground",
  },
  {
    id: "resolve",
    name: "Resolve",
    persona:
      "Holds the line under threat, pain, exhaustion, or sudden danger.",
    color: "#d05147",
    startingLevel: 5,
    visualPrompt:
      "trembling double-exposed scarlet bust braced behind crackling crimson contours and raw burnt-rust brushstrokes against obsidian void",
  },
  {
    id: "clout",
    name: "Clout",
    persona:
      "Measures leverage, bluffs, status, and who actually commands the room.",
    color: "#d9a952",
    startingLevel: 4,
    visualPrompt:
      "shadowed fractured porcelain half-mask unraveling into luminous golden silk ribbons and tarnished brass scales out of matte dark canvas",
  },
];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function slugifyVoiceId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "voice";
}

export function normalizeVoiceColor(raw?: string, index = 0): string {
  const trimmed = raw?.trim() ?? "";
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return VOICE_PALETTE[Math.abs(index) % VOICE_PALETTE.length];
}

export function darkenHexForButton(hex: string): string {
  const normalized = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : "#d05147";
  const r = Math.max(24, Math.round(parseInt(normalized.slice(1, 3), 16) * 0.56));
  const g = Math.max(24, Math.round(parseInt(normalized.slice(3, 5), 16) * 0.56));
  const b = Math.max(24, Math.round(parseInt(normalized.slice(5, 7), 16) * 0.56));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

function titleCaseFromId(id: string): string {
  return id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function makeShortLabel(name: string): string {
  const clean = name.trim();
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 2)}${parts[1].slice(0, 2)}`.toUpperCase();
  }
  return clean.slice(0, 4).toUpperCase();
}

export function resolveStoryVoices(
  storyOrVoices?: Story | StoryVoice[] | null
): StoryVoice[] {
  const list = Array.isArray(storyOrVoices)
    ? storyOrVoices
    : storyOrVoices?.voices;
  if (Array.isArray(list) && list.length > 0) {
    return list;
  }
  return CLASSIC_DEFAULT_VOICES;
}

export interface VoiceMeta {
  id: string;
  name: string;
  label: string;
  shortLabel: string;
  persona: string;
  hex: string;
  btnBg: string;
  visualPrompt?: string;
  portraitUrl?: string;
}

export function pickDemoVoicePortrait(
  voice: Pick<StoryVoice, "id" | "name" | "persona" | "color">
): string {
  const hay = `${voice.id} ${voice.name} ${voice.persona}`.toLowerCase();
  if (/(salt nerve|mercy|hull|route|endur|coastal|moss|root|wind|rain|weather|ear|lichen)/.test(hay) && !/(forensic|telemetry|ledger|clockwork|anatomy)/.test(hay)) {
    return "/demo-art/voice-sensory.jpg";
  }
  if (/(insight|logic|forensic|telemetry|ledger|anatomy|eye|clockwork|cold|exit|sharp|deduc|reason)/.test(hay)) {
    return "/demo-art/voice-analytical.jpg";
  }
  if (/(psyche|memory|archive|inland|echo|ghost|fever|dream|tidal|regret|hollow|bloodline|pale|night)/.test(hay)) {
    return "/demo-art/voice-psyche.jpg";
  }
  if (/(half-light|nerve|dread|grit|blood|alarm|spite|spine|resolve|panic|danger|threat|iron|red|brittle|thin ice)/.test(hay)) {
    return "/demo-art/voice-visceral.jpg";
  }
  if (/(velvet|clout|poise|court|tongue|hustle|authority|backchannel|charm|rank|diplom|whisper|gilded|silk)/.test(hay)) {
    return "/demo-art/voice-social.jpg";
  }
  if (/(wit|lucky|ruin|hands|reckless|grace|gallows|wild|spark|chaos|gambl|jest|grin)/.test(hay)) {
    return "/demo-art/voice-wild.jpg";
  }

  const color = (voice.color ?? "").toLowerCase();
  if (color.includes("5cb6") || color.includes("73a8")) return "/demo-art/voice-analytical.jpg";
  if (color.includes("a578") || color.includes("8b6")) return "/demo-art/voice-psyche.jpg";
  if (color.includes("d051") || color.includes("c95d")) return "/demo-art/voice-visceral.jpg";
  if (color.includes("d9a9")) return "/demo-art/voice-social.jpg";
  if (color.includes("7f94")) return "/demo-art/voice-sensory.jpg";
  if (color.includes("e086") || color.includes("d47a")) return "/demo-art/voice-wild.jpg";

  const pool = [
    "/demo-art/voice-analytical.jpg",
    "/demo-art/voice-psyche.jpg",
    "/demo-art/voice-visceral.jpg",
    "/demo-art/voice-social.jpg",
    "/demo-art/voice-sensory.jpg",
    "/demo-art/voice-wild.jpg",
  ];
  return pool[hashString(hay || "voice") % pool.length];
}

export function synthesizeVoiceVisualPrompt(
  voice: Pick<StoryVoice, "name" | "persona" | "color">,
  genre?: string,
  premise?: string
): string {
  const worldHint = [genre?.trim(), premise?.trim().slice(0, 90)]
    .filter(Boolean)
    .join(" — ");
  const essence = voice.persona?.trim() || `embodies ${voice.name.toLowerCase()}`;
  return [
    `fractured surrealist human silhouette symbolizing "${voice.name}" (${essence})`,
    worldHint ? `echoing the imagery of ${worldHint}` : "",
    `abstract anatomical apparition glowing in ${voice.color || "#d9a952"} emerging starkly out of deep matte charcoal-obsidian void`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function getVoiceMeta(
  storyOrVoices: Story | StoryVoice[] | null | undefined,
  statId: string
): VoiceMeta {
  const voices = resolveStoryVoices(storyOrVoices);
  const needle = statId.trim().toLowerCase();
  const matched = voices.find(
    (v) => v.id.toLowerCase() === needle || v.name.toLowerCase() === needle
  );

  if (matched) {
    const hex = normalizeVoiceColor(matched.color);
    return {
      id: matched.id,
      name: matched.name,
      label: matched.name.toUpperCase(),
      shortLabel: makeShortLabel(matched.name),
      persona: matched.persona,
      hex,
      btnBg: darkenHexForButton(hex),
      visualPrompt: matched.visualPrompt,
      portraitUrl: matched.portraitUrl,
    };
  }

  const fallbackHex = VOICE_PALETTE[hashString(needle || "voice") % VOICE_PALETTE.length];
  const fallbackName = titleCaseFromId(statId || "Voice");
  return {
    id: slugifyVoiceId(statId || "voice"),
    name: fallbackName,
    label: fallbackName.toUpperCase(),
    shortLabel: makeShortLabel(fallbackName),
    persona: "",
    hex: fallbackHex,
    btnBg: darkenHexForButton(fallbackHex),
  };
}

const KEYWORD_CLUSTERS: Record<string, string[]> = {
  analytical: ["insight", "logic", "forensic", "telemetry", "eye", "memory", "mind", "reason", "deduct", "clock", "cold", "clue"],
  emotional: ["psyche", "empathy", "heart", "soul", "inland", "ghost", "dream", "memory", "tongue", "velvet", "cabin", "dread", "fever"],
  grit: ["resolve", "nerve", "grit", "pain", "endurance", "steel", "body", "hull", "blood", "iron", "half-light", "fear", "survive"],
  social: ["clout", "poise", "authority", "charm", "drama", "backchannel", "guile", "whisper", "tongue", "court", "influence", "bluff", "oath"],
};

export function inferVoiceForTone(tone: string, voices: StoryVoice[]): string {
  const list = voices.length > 0 ? voices : CLASSIC_DEFAULT_VOICES;
  const lower = tone.trim().toLowerCase();

  const exact = list.find(
    (v) => v.id.toLowerCase() === lower || v.name.toLowerCase() === lower
  );
  if (exact) return exact.id;

  const partial = list.find(
    (v) =>
      lower.includes(v.id.toLowerCase()) ||
      lower.includes(v.name.toLowerCase()) ||
      v.name.toLowerCase().includes(lower)
  );
  if (partial && lower.length >= 3) return partial.id;

  let targetClusters: string[] = [];
  if (/(insight|analytical|logic|clue|inspect|deduc|tech|scan)/.test(lower)) {
    targetClusters = KEYWORD_CLUSTERS.analytical;
  } else if (/(psyche|social|empathy|feel|dream|intuition|heart)/.test(lower)) {
    targetClusters = KEYWORD_CLUSTERS.emotional;
  } else if (/(clout|deceptive|motor|charm|bluff|persuad|authority|status)/.test(lower)) {
    targetClusters = KEYWORD_CLUSTERS.social;
  } else if (/(resolve|force|bold|danger|grit|risk|fight|endur)/.test(lower)) {
    targetClusters = KEYWORD_CLUSTERS.grit;
  }

  if (targetClusters.length > 0) {
    let bestVoice = list[0];
    let bestScore = -1;
    for (const v of list) {
      const hay = `${v.id} ${v.name} ${v.persona}`.toLowerCase();
      let score = 0;
      for (const kw of targetClusters) {
        if (hay.includes(kw)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestVoice = v;
      }
    }
    if (bestScore > 0) return bestVoice.id;
  }

  return list[0].id;
}

export function isSocialAffinityVoice(voice?: StoryVoice): boolean {
  if (!voice) return false;
  const hay = `${voice.id} ${voice.name} ${voice.persona}`.toLowerCase();
  return /(psyche|clout|social|empathy|charm|persuad|poise|tongue|authority|backchannel|drama|suggestion|diplomacy|trust|lie|bluff)/.test(
    hay
  );
}

export function normalizeStoryVoices(
  rawVoices: Array<Partial<StoryVoice> & { name: string }>,
  _fallbackTitle?: string
): StoryVoice[] {
  const seenIds = new Set<string>();
  const out: StoryVoice[] = [];

  for (let i = 0; i < rawVoices.length && out.length < 10; i++) {
    const raw = rawVoices[i];
    const cleanName = raw.name?.trim();
    if (!cleanName) continue;

    const baseId = slugifyVoiceId(raw.id?.trim() || cleanName);
    let uniqueId = baseId;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${baseId}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(uniqueId);

    const rawLevel = Number(raw.startingLevel);
    const startingLevel = Number.isFinite(rawLevel)
      ? Math.max(1, Math.min(8, Math.round(rawLevel)))
      : 5;

    out.push({
      id: uniqueId,
      name: cleanName.slice(0, 40),
      persona:
        raw.persona?.trim().slice(0, 220) ||
        `An inner faculty shaped by ${cleanName.toLowerCase()}.`,
      color: normalizeVoiceColor(raw.color, out.length),
      startingLevel,
      ...(raw.visualPrompt?.trim()
        ? { visualPrompt: raw.visualPrompt.trim().slice(0, 400) }
        : {}),
      ...(raw.portraitUrl?.trim()
        ? { portraitUrl: raw.portraitUrl.trim() }
        : {}),
    });
  }

  return out;
}

export function buildDemoVoicesForPreset(
  title: string,
  customVoices?: CustomVoiceInput[]
): StoryVoice[] {
  if (customVoices && customVoices.length > 0) {
    const normalized = normalizeStoryVoices(
      customVoices.map((v, i) => ({
        id: slugifyVoiceId(v.name),
        name: v.name,
        persona: v.persona,
        color: normalizeVoiceColor(v.color, i),
        startingLevel: v.startingLevel ?? 5,
        visualPrompt: v.visualPrompt,
        portraitUrl: v.portraitUrl,
      }))
    );
    if (normalized.length > 0) return normalized;
  }

  const lower = title.toLowerCase();
  if (lower.includes("cinder")) {
    return [
      {
        id: "clockwork-eye",
        name: "Clockwork Eye",
        persona:
          "Counts missing gears, false seals, and timing gaps down to the half-second.",
        color: "#5cb6d4",
        startingLevel: 5,
        visualPrompt:
          "fractured profile pierced by spinning cyan escapement gears, brass caliper arcs, and ticking constellation marks against obsidian canvas",
      },
      {
        id: "velvet-tongue",
        name: "Velvet Tongue",
        persona:
          "Turns flattery and court phrasing into razor wire without raising your voice.",
        color: "#a578d6",
        startingLevel: 5,
        visualPrompt:
          "shadowed court mask unraveling into violet silk ribbons and coiled wax-sealed letters floating over dark twilight void",
      },
      {
        id: "court-poise",
        name: "Court Poise",
        persona:
          "Knows who bows first, who glances at the door, and how to hold a room.",
        color: "#d9a952",
        startingLevel: 4,
        visualPrompt:
          "poised gilded bust balanced beside tarnished brass scales and candlelit ochre smoke against matte charcoal linen",
      },
      {
        id: "furnace-dread",
        name: "Furnace Dread",
        persona:
          "Feels the heat beneath the marble floor and smells panic before blood spills.",
        color: "#d05147",
        startingLevel: 5,
        visualPrompt:
          "trembling crimson silhouette fractured by molten furnace seams and raw scarlet ash embers flaring out of obsidian darkness",
      },
      {
        id: "backchannel",
        name: "Backchannel",
        persona:
          "Remembers every debt, dead-drop, and guild rumor worth trading tonight.",
        color: "#7f9468",
        startingLevel: 4,
        visualPrompt:
          "whispering half-head tangled in sage telegraph wires, wax keys, and mossy corridor roots emerging from dark slate oil",
      },
    ];
  }

  if (lower.includes("orbital")) {
    return [
      {
        id: "cold-telemetry",
        name: "Cold Telemetry",
        persona:
          "Checks pressure curves, checksums, and oxygen math before trusting a face.",
        color: "#5cb6d4",
        startingLevel: 5,
        visualPrompt:
          "geometric frost-rimmed profile crossed by cyan telemetry arcs, refractive prism lines, and orbital rings against deep space charcoal",
      },
      {
        id: "hull-sense",
        name: "Hull Sense",
        persona:
          "Listens to bulkheads ticking through the soles of your boots.",
        color: "#73a89e",
        startingLevel: 5,
        visualPrompt:
          "sculpted anatomical ear fused with riveted steel ribs and pale condensation threads glowing seafoam against dark void",
      },
      {
        id: "cabin-fever",
        name: "Cabin Fever",
        persona:
          "Whispers theories into dark glass when the silence lasts too long.",
        color: "#a578d6",
        startingLevel: 5,
        visualPrompt:
          "double-exposed dissolving astronaut visor reflecting violet lunar halos, phantom moths, and static ink ripples",
      },
      {
        id: "salvager-grit",
        name: "Salvager Grit",
        persona:
          "Keeps shaking hands steady when the airlock light turns amber.",
        color: "#e0864b",
        startingLevel: 4,
        visualPrompt:
          "fractured stoic bust splintered with burnt-orange welding sparks, brass valves, and fevered impasto strokes on obsidian ground",
      },
    ];
  }

  return [
    {
      id: "tide-memory",
      name: "Tide Memory",
      persona:
        "Recalls dead frequencies, old shipwrecks, and echoes that shouldn't repeat.",
      color: "#a578d6",
      startingLevel: 5,
      visualPrompt:
        "spectral head dissolving into dark harbor tide ripples, faint violet radio waves, and pale nocturnal moths over obsidian oil",
    },
    {
      id: "forensics",
      name: "Forensics",
      persona:
        "Reads wet ink, salt stains, and bent brass for the real sequence of events.",
      color: "#5cb6d4",
      startingLevel: 5,
      visualPrompt:
        "fractured analytical profile intersected by cyan magnifying glass prisms, compass ticks, and fine ink arcs against dark canvas",
    },
    {
      id: "half-light",
      name: "Half-Light",
      persona:
        "Flashes sharp paranoia whenever fog swallows the stairwell behind you.",
      color: "#d05147",
      startingLevel: 4,
      visualPrompt:
        "jagged trembling scarlet silhouette radiating crimson static sparks and raw feral brushstrokes out of pitch charcoal void",
    },
    {
      id: "harbor-clout",
      name: "Harbor Clout",
      persona:
        "Weighs seals, warrants, dock rank, and who decides which boat leaves.",
      color: "#d9a952",
      startingLevel: 4,
      visualPrompt:
        "shadowed authoritative half-mask framed by tarnished gold anchor chains, brass seals, and ochre lantern smoke on dark ground",
    },
    {
      id: "salt-nerve",
      name: "Salt Nerve",
      persona:
        "Endures cold wind, sleepless nights, and staring down a cornered witness.",
      color: "#7f9468",
      startingLevel: 5,
      visualPrompt:
        "weathered watchful eye and stone-jaw silhouette interlaced with creeping coastal roots, rain threads, and pale olive mist",
    },
  ];
}
