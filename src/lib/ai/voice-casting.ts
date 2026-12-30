import { getVoiceProviderMeta } from "../game/model-catalog";
import type {
  CharacterProfile,
  CharacterVoiceProfile,
  Story,
  VoiceAge,
  VoiceGender,
  VoiceProviderId,
} from "../game/types";

export interface CastableVoiceCandidate {
  id: string;
  label: string;
  note: string;
  gender: VoiceGender;
  age: VoiceAge;
  tags: string[];
}

const AGE_RANK: Record<VoiceAge, number> = {
  young: 0,
  adult: 1,
  middle: 2,
  older: 3,
};

const SYNONYM_GROUPS: string[][] = [
  ["gravelly", "raspy", "rough", "hoarse", "gritty", "scratchy"],
  ["deep", "low", "baritone", "bass", "resonant", "grave"],
  ["authoritative", "commanding", "firm", "stern", "imposing", "bossy"],
  ["warm", "gentle", "kind", "soothing", "friendly", "tender", "maternal"],
  ["soft", "quiet", "whisper", "whispery", "hushed", "intimate", "breathy"],
  ["calm", "measured", "composed", "steady", "poised", "level", "patient"],
  ["sharp", "crisp", "cold", "clipped", "icy", "cutting", "clinical"],
  ["formal", "refined", "posh", "aristocratic", "polite", "proper", "cultured"],
  ["british", "english", "scottish", "uk"],
  ["bright", "energetic", "lively", "youthful", "agile", "animated"],
  ["wry", "sarcastic", "dry", "ironic", "quick", "cheeky"],
  ["weathered", "wise", "aged", "seasoned", "worn", "tired"],
  ["dramatic", "intense", "theatrical", "cinematic", "brooding"],
  ["clear", "conversational", "natural", "grounded"],
];

const CANONICAL_TAG_MAP = new Map<string, string>();
for (const group of SYNONYM_GROUPS) {
  const canonical = group[0];
  for (const term of group) {
    CANONICAL_TAG_MAP.set(term, canonical);
  }
}

const FEMALE_NAMES = new Set([
  "maren", "elena", "claire", "sarah", "nadia", "vera", "lyra", "freya",
  "helena", "marta", "iris", "ines", "beatrice", "agnes", "marge", "evelyn",
  "hannah", "abby", "anna", "alice", "sophia", "maya", "rachel", "bella",
  "serena", "vivian", "clara", "nora", "eva", "eliza", "miriam", "naomi",
  "sylvia", "odette", "celeste", "maeve", "margaret", "ruth", "esther",
]);

const MALE_NAMES = new Set([
  "elias", "julian", "gideon", "marcus", "arthur", "victor", "silas", "thomas",
  "henry", "caleb", "dante", "romain", "adrian", "ethan", "cody", "rafe",
  "alistair", "george", "daniel", "adam", "antoni", "michael", "ryan", "hugh",
  "owen", "felix", "roman", "walter", "edward", "harold", "martin", "samuel",
  "jonah", "ezra", "nikolai", "matteo", "lorenzo", "hector", "oscar",
]);

function stableHash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function canonicalizeTerms(raw: string): Set<string> {
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const result = new Set<string>();
  for (const token of tokens) {
    const canon = CANONICAL_TAG_MAP.get(token);
    if (canon) result.add(canon);
  }
  return result;
}

export function getCastingPool(
  provider: Exclude<VoiceProviderId, "off">,
  model?: string
): CastableVoiceCandidate[] {
  const meta = getVoiceProviderMeta(provider);
  let raw = meta.voices.filter((v) => v.id.trim().length > 0);

  if (provider === "deepinfra" && model) {
    const lower = model.toLowerCase();
    if (lower.includes("qwen3-tts")) {
      const qwen = raw.filter((v) =>
        /^(ryan|vivian|serena|uncle_fu|dylan|eric|aiden|ono_anna|sohee)$/i.test(
          v.id
        )
      );
      if (qwen.length > 0) raw = qwen;
    } else if (lower.includes("kokoro")) {
      const kokoro = raw.filter((v) => /^(am|af|bm|bf)_/i.test(v.id));
      if (kokoro.length > 0) raw = kokoro;
    }
  }

  return raw.map((v) => ({
    id: v.id,
    label: v.label,
    note: v.note,
    gender: v.gender ?? "androgynous",
    age: v.age ?? "adult",
    tags: v.tags ?? [],
  }));
}

export function findVoiceCandidate(
  provider: Exclude<VoiceProviderId, "off">,
  voiceId?: string | null,
  model?: string
): CastableVoiceCandidate | undefined {
  const id = voiceId?.trim();
  if (!id) return undefined;
  const pool = getCastingPool(provider, model);
  const found = pool.find((c) => c.id === id);
  if (found) return found;
  const all = getVoiceProviderMeta(provider).voices;
  const fallback = all.find((v) => v.id === id);
  if (!fallback) return undefined;
  return {
    id: fallback.id,
    label: fallback.label,
    note: fallback.note,
    gender: fallback.gender ?? "androgynous",
    age: fallback.age ?? "adult",
    tags: fallback.tags ?? [],
  };
}

export function inferCharacterVoiceProfile(
  character: Pick<
    CharacterProfile,
    "name" | "role" | "bio" | "visualPrompt" | "voiceProfile"
  >
): CharacterVoiceProfile {
  if (
    character.voiceProfile &&
    (character.voiceProfile.gender === "female" ||
      character.voiceProfile.gender === "male" ||
      character.voiceProfile.gender === "androgynous") &&
    (character.voiceProfile.age === "young" ||
      character.voiceProfile.age === "adult" ||
      character.voiceProfile.age === "middle" ||
      character.voiceProfile.age === "older")
  ) {
    return {
      gender: character.voiceProfile.gender,
      age: character.voiceProfile.age,
      timbre: character.voiceProfile.timbre?.trim() || "clear measured",
    };
  }

  const text = `${character.name} ${character.role} ${character.bio} ${character.visualPrompt}`.toLowerCase();
  const firstWord = character.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)[0] ?? "";

  let femaleScore = 0;
  let maleScore = 0;

  const femaleMatches = text.match(
    /\b(she|her|hers|woman|women|lady|girl|mother|sister|widow|matron|duchess|queen|witch|madame|mrs|miss|ms|priestess|waitress|actress|daughter|aunt|grandmother|contralto|soprano|female)\b/g
  );
  const maleMatches = text.match(
    /\b(he|him|his|man|men|gentleman|boy|father|brother|lord|king|sir|mr|patriarch|bearded|beard|mustache|moustache|stubble|baritone|bass|son|uncle|grandfather|waiter|actor|male|manly)\b/g
  );

  if (femaleMatches) femaleScore += femaleMatches.length * 2;
  if (maleMatches) maleScore += maleMatches.length * 2;
  if (FEMALE_NAMES.has(firstWord)) femaleScore += 3;
  if (MALE_NAMES.has(firstWord)) maleScore += 3;

  let gender: VoiceGender = "androgynous";
  if (femaleScore > maleScore && femaleScore >= 2) gender = "female";
  else if (maleScore > femaleScore && maleScore >= 2) gender = "male";

  let age: VoiceAge = "adult";
  if (
    /\b(elderly|old|aged|ancient|senior|wrinkled|white-haired|silver-haired|gray-haired|grey-haired|crone|patriarch|matron|grandmother|grandfather|sixties|seventies|eighties|retired|frail)\b/.test(
      text
    )
  ) {
    age = "older";
  } else if (
    /\b(middle-aged|middle aged|forties|fifties|weathered|grizzled|seasoned|scarred veteran|veteran|late forties|early fifties)\b/.test(
      text
    )
  ) {
    age = "middle";
  } else if (
    /\b(young|youthful|teen|teenager|rookie|apprentice|student|twenties|kid|boy|girl|junior|fresh-faced|boyish|girlish)\b/.test(
      text
    )
  ) {
    age = "young";
  }

  const matchedTags = Array.from(canonicalizeTerms(text)).slice(0, 4);
  return {
    gender,
    age,
    timbre: matchedTags.length > 0 ? matchedTags.join(" ") : "clear measured",
  };
}

export function castCharacterVoice(params: {
  character: CharacterProfile;
  provider: Exclude<VoiceProviderId, "off">;
  model?: string;
  narratorVoiceId?: string;
  usedVoiceCounts: Map<string, number>;
}): {
  voiceId: string;
  label: string;
  profile: CharacterVoiceProfile;
  score: number;
} {
  const pool = getCastingPool(params.provider, params.model);
  const profile = inferCharacterVoiceProfile(params.character);
  if (pool.length === 0) {
    return {
      voiceId: params.narratorVoiceId?.trim() || "",
      label: "Default",
      profile,
      score: 0,
    };
  }

  const wantedTags = canonicalizeTerms(profile.timbre);
  const narratorId = params.narratorVoiceId?.trim() || "";

  let best = pool[0];
  let bestScore = -Infinity;

  for (const candidate of pool) {
    let score = 0;

    // Gender compatibility
    if (profile.gender === "androgynous") {
      score += candidate.gender === "androgynous" ? 40 : 15;
    } else if (candidate.gender === profile.gender) {
      score += 60;
    } else if (candidate.gender === "androgynous") {
      score += 18;
    } else {
      score -= 80;
    }

    // Age proximity
    const ageDist = Math.abs(AGE_RANK[profile.age] - AGE_RANK[candidate.age]);
    if (ageDist === 0) score += 24;
    else if (ageDist === 1) score += 12;
    else if (ageDist === 2) score -= 4;
    else score -= 12;

    // Timbre / accent overlap
    const candTags = canonicalizeTerms(
      `${candidate.tags.join(" ")} ${candidate.note}`
    );
    let overlap = 0;
    for (const tag of wantedTags) {
      if (candTags.has(tag)) overlap += 1;
    }
    score += Math.min(36, overlap * 12);

    // Avoid colliding with the narrator
    if (narratorId && candidate.id === narratorId) {
      score -= 120;
    }

    // Avoid colliding with already-cast NPCs
    const usedCount = params.usedVoiceCounts.get(candidate.id) ?? 0;
    if (usedCount > 0) {
      score -= 95 * usedCount;
    }

    // Deterministic tie-breaker per character + candidate
    score += (stableHash(`${params.character.id}:${candidate.id}`) % 1000) / 1000;

    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return {
    voiceId: best.id,
    label: best.label,
    profile,
    score: bestScore,
  };
}

export function autoCastRosterForProvider(params: {
  characters: Record<string, CharacterProfile>;
  provider: Exclude<VoiceProviderId, "off">;
  model?: string;
  narratorVoiceId?: string;
  onlyCharacterIds?: string[];
}): Record<string, CharacterProfile> {
  const pool = getCastingPool(params.provider, params.model);
  const validIds = new Set(pool.map((c) => c.id));
  const usedVoiceCounts = new Map<string, number>();

  const next: Record<string, CharacterProfile> = {};
  for (const [id, char] of Object.entries(params.characters)) {
    next[id] = {
      ...char,
      voiceAssignments: char.voiceAssignments
        ? { ...char.voiceAssignments }
        : undefined,
    };
    const existing = char.voiceAssignments?.[params.provider]?.trim();
    if (existing && (validIds.size === 0 || validIds.has(existing))) {
      usedVoiceCounts.set(existing, (usedVoiceCounts.get(existing) ?? 0) + 1);
    }
  }

  const targetIds = (
    params.onlyCharacterIds ?? Object.keys(next)
  )
    .filter((id) => Boolean(next[id]))
    .sort((a, b) => a.localeCompare(b));

  for (const id of targetIds) {
    const char = next[id];
    const existing = char.voiceAssignments?.[params.provider]?.trim();
    if (existing && (validIds.size === 0 || validIds.has(existing))) {
      continue;
    }

    const cast = castCharacterVoice({
      character: char,
      provider: params.provider,
      model: params.model,
      narratorVoiceId: params.narratorVoiceId,
      usedVoiceCounts,
    });

    char.voiceProfile = cast.profile;
    char.voiceAssignments = {
      ...(char.voiceAssignments ?? {}),
      [params.provider]: cast.voiceId,
    };
    usedVoiceCounts.set(
      cast.voiceId,
      (usedVoiceCounts.get(cast.voiceId) ?? 0) + 1
    );
  }

  return next;
}

export function resolveCastVoiceForCharacter(params: {
  story: Pick<Story, "characters">;
  characterId: string;
  provider: Exclude<VoiceProviderId, "off">;
  model?: string;
  narratorVoiceId?: string;
}): {
  voiceId: string;
  voiceLabel: string;
  profile: CharacterVoiceProfile;
  newlyAssigned: boolean;
} {
  const char = params.story.characters[params.characterId];
  if (!char) {
    return {
      voiceId: params.narratorVoiceId?.trim() || "",
      voiceLabel: "Default",
      profile: { gender: "androgynous", age: "adult", timbre: "clear measured" },
      newlyAssigned: false,
    };
  }

  const pool = getCastingPool(params.provider, params.model);
  const validIds = new Set(pool.map((c) => c.id));
  const profile = inferCharacterVoiceProfile(char);

  const assigned = char.voiceAssignments?.[params.provider]?.trim();
  if (assigned && (validIds.size === 0 || validIds.has(assigned))) {
    const meta = findVoiceCandidate(params.provider, assigned, params.model);
    return {
      voiceId: assigned,
      voiceLabel: meta?.label ?? assigned,
      profile,
      newlyAssigned: false,
    };
  }

  // Legacy voiceId fallback ONLY when the ID actually exists in this provider's pool.
  const legacy = char.voiceId?.trim();
  if (legacy && validIds.has(legacy)) {
    const meta = findVoiceCandidate(params.provider, legacy, params.model);
    return {
      voiceId: legacy,
      voiceLabel: meta?.label ?? legacy,
      profile,
      newlyAssigned: true,
    };
  }

  const usedVoiceCounts = new Map<string, number>();
  for (const [id, other] of Object.entries(params.story.characters)) {
    if (id === params.characterId) continue;
    const otherAssigned = other.voiceAssignments?.[params.provider]?.trim();
    if (otherAssigned && (validIds.size === 0 || validIds.has(otherAssigned))) {
      usedVoiceCounts.set(
        otherAssigned,
        (usedVoiceCounts.get(otherAssigned) ?? 0) + 1
      );
    }
  }

  const cast = castCharacterVoice({
    character: char,
    provider: params.provider,
    model: params.model,
    narratorVoiceId: params.narratorVoiceId,
    usedVoiceCounts,
  });

  return {
    voiceId: cast.voiceId,
    voiceLabel: cast.label,
    profile: cast.profile,
    newlyAssigned: true,
  };
}
