import type {
  EquipmentSlot,
  EquippableItemMeta,
  EquippedLoadout,
  GameState,
  ProtagonistProfile,
  ProtagonistTraits,
  Story,
  StoryVoice,
} from "./types";
import { CLASSIC_DEFAULT_VOICES } from "./voices";

export interface EquipmentSlotMeta {
  slot: EquipmentSlot;
  label: string;
  shortLabel: string;
  group: "worn" | "held";
  emptyText: string;
}

export const EQUIPMENT_SLOTS: EquipmentSlotMeta[] = [
  {
    slot: "head",
    label: "Head",
    shortLabel: "Head",
    group: "worn",
    emptyText: "Bareheaded",
  },
  {
    slot: "outerwear",
    label: "Outerwear",
    shortLabel: "Coat",
    group: "worn",
    emptyText: "No outer coat",
  },
  {
    slot: "outfit",
    label: "Outfit",
    shortLabel: "Outfit",
    group: "worn",
    emptyText: "Plain travel clothes",
  },
  {
    slot: "accessory",
    label: "Accessory",
    shortLabel: "Trinket",
    group: "worn",
    emptyText: "Nothing worn",
  },
  {
    slot: "leftHand",
    label: "Left Hand",
    shortLabel: "Left",
    group: "held",
    emptyText: "Empty hand",
  },
  {
    slot: "rightHand",
    label: "Right Hand",
    shortLabel: "Right",
    group: "held",
    emptyText: "Empty hand",
  },
];

export const DEFAULT_ITEM_CATALOG: Record<string, EquippableItemMeta> = {
  "Storm-Waxed Trench Coat": {
    name: "Storm-Waxed Trench Coat",
    slot: "outerwear",
    description:
      "Heavy navy-charcoal oilskin stiff with salt spray and brass snaps. Smells faintly of harbor diesel and old tobacco.",
    visualDetail:
      "damp heavy navy-charcoal storm trench coat with upturned collar and tarnished brass buttons",
    statBonuses: { resolve: 1 },
  },
  "Salt-Knit Wool Sweater": {
    name: "Salt-Knit Wool Sweater",
    slot: "outfit",
    description:
      "Coarse slate-olive fisherman knit, cuffs rolled back from years of leaning over damp chart tables.",
    visualDetail:
      "salt-worn ribbed slate-olive wool sweater with rolled cuffs over dark canvas work trousers and leather boots",
  },
  "Ochre Signal Scarf": {
    name: "Ochre Signal Scarf",
    slot: "accessory",
    description:
      "Frayed amber knit worn tight against breakwater gusts. A dull color that somehow refuses to fade into fog.",
    visualDetail: "worn ochre knit neck scarf tucked warmly at the collar",
    statBonuses: { psyche: 1 },
  },
  "Oilskin Harbor Cap": {
    name: "Oilskin Harbor Cap",
    slot: "head",
    description:
      "Rain-beaten peaked cap salvaged from an old dock patrol locker. Keeps salt water out of your eyes.",
    visualDetail: "dark weathered oilskin peaked harbor cap pulled low",
    statBonuses: { resolve: 1 },
  },
  "Cracked Brass Receiver": {
    name: "Cracked Brass Receiver",
    slot: "rightHand",
    description:
      "Pocket shortwave unit taped around a split dial. Still catches tomorrow's static clearer than anyone's radio should.",
    visualDetail: "small cracked brass radio receiver with a short bent antenna",
    statBonuses: { insight: 1 },
  },
  "Tide Schedule": {
    name: "Tide Schedule",
    slot: "leftHand",
    description:
      "Rain-warped booklet of harbor tables, scribbled over in trembling pencil with dates that haven't arrived yet.",
    visualDetail: "folded rain-warped paper tide ledger booklet",
    statBonuses: { psyche: 1 },
  },
  "Salt-Glass Prism": {
    name: "Salt-Glass Prism",
    slot: "rightHand",
    description:
      "Chipped wedge of Fresnel lens glass that bends pale amber light into sharp doubles even in dim rooms.",
    visualDetail: "small faintly glowing amber chipped glass prism",
    statBonuses: { insight: 1 },
  },
  "Stamped Frequency Card": {
    name: "Stamped Frequency Card",
    slot: "leftHand",
    description:
      "Stiff archive card punched with banned carrier numbers and stamped in wet vermilion ink.",
    visualDetail: "stained stiff index card marked with red wax stamp",
    statBonuses: { clout: 1 },
  },
  "Waterlogged Cipher Key": {
    name: "Waterlogged Cipher Key",
    slot: "rightHand",
    description:
      "Swollen steel keyring holding a notched brass blade machined for a tide-gate that isn't on current maps.",
    visualDetail: "heavy tarnished notched brass key hanging from a steel ring",
    statBonuses: { insight: 1 },
  },
  "Harbor Master Token": {
    name: "Harbor Master Token",
    slot: "accessory",
    description:
      "Heavy brass transit disc stamped with an anchor sigil. Opens doors politely before anyone asks for a warrant.",
    visualDetail: "tarnished brass harbor master medallion pinned to the coat",
    statBonuses: { clout: 1 },
  },
  "Obsidian Envoy Longcoat": {
    name: "Obsidian Envoy Longcoat",
    slot: "outerwear",
    description:
      "Tailored court velvet cut sharp through the shoulders, weighed down with tarnished brass clasps.",
    visualDetail:
      "obsidian-velvet tailored knee-length longcoat with tarnished brass clasps and high stiff collar",
    statBonuses: { clout: 1 },
  },
  "Clockwork Court Tunic": {
    name: "Clockwork Court Tunic",
    slot: "outfit",
    description:
      "Dark fitted waistcoat and wool trousers beneath the longcoat—built to survive long nights of polite knives.",
    visualDetail:
      "dark fitted court waistcoat, tailored wool trousers, and polished leather riding boots",
  },
  "Signet Collar Pin": {
    name: "Signet Collar Pin",
    slot: "accessory",
    description:
      "Warm gilt crest badge worn at the lapel. Half the council bows to it; the rest keep track of who wears it.",
    visualDetail: "small tarnished gold signet pin fastened at the collar",
    statBonuses: { clout: 1 },
  },
  "Wax-Sealed Decree": {
    name: "Wax-Sealed Decree",
    slot: "rightHand",
    description:
      "Folded parchment heavy with crimson sealing wax bearing your crest—fresh enough to smell of melted resin.",
    visualDetail: "folded parchment decree stamped with a bright crimson wax seal",
    statBonuses: { clout: 1 },
  },
  "Brass Keyhole Pick": {
    name: "Brass Keyhole Pick",
    slot: "leftHand",
    description:
      "Slender clockmaker's tensioner tucked between thumb and knuckle. Quieter than asking the Chancellor's guards.",
    visualDetail: "slender tarnished brass keyhole pick held between fingers",
    statBonuses: { insight: 1 },
  },
  "Patched Thermal Parka": {
    name: "Patched Thermal Parka",
    slot: "outerwear",
    description:
      "Insulated slate-charcoal flight shell stitched with orange salvage tape across one torn shoulder seam.",
    visualDetail:
      "patched charcoal-slate insulated flight parka with upturned padded collar and faded ochre shoulder stripe",
    statBonuses: { resolve: 1 },
  },
  "Orbital Flight Suit": {
    name: "Orbital Flight Suit",
    slot: "outfit",
    description:
      "Dark ribbed thermal undersuit with scuffed harness webbing and heavy magnetic-sole deck boots.",
    visualDetail:
      "dark fitted thermal undersuit with utility belt and heavy magnetic-sole work boots",
  },
  "Diagnostic Slate": {
    name: "Diagnostic Slate",
    slot: "rightHand",
    description:
      "Rugged pocket tablet with a hairline crack glowing faint amber through cold-sleep condensation.",
    visualDetail: "small rugged cracked handheld slate emitting faint amber glow",
    statBonuses: { insight: 1 },
  },
  "Override Fob": {
    name: "Override Fob",
    slot: "leftHand",
    description:
      "Weighted brass bulkhead token wired for hard manual cycle overrides—legal in precisely zero corridors.",
    visualDetail: "compact brass override key fob with short worn lanyard",
    statBonuses: { resolve: 1 },
  },
};

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function inferItemMeta(name: string): EquippableItemMeta {
  const clean = name.trim();
  const known = DEFAULT_ITEM_CATALOG[clean];
  if (known) return known;

  const lower = clean.toLowerCase();
  let slot: EquipmentSlot = "rightHand";
  if (/(coat|jacket|cloak|parka|greatcoat|trench|mantle|cape)/.test(lower)) {
    slot = "outerwear";
  } else if (/(hat|cap|hood|helm|helmet|beret|glasses|spectacles|goggles|mask)/.test(lower)) {
    slot = "head";
  } else if (/(suit|shirt|sweater|tunic|uniform|dress|vest|trousers|boots|robe|armor)/.test(lower)) {
    slot = "outfit";
  } else if (/(scarf|ring|pin|badge|locket|watch|amulet|medallion|token|necklace|tie|brooch|gloves|belt)/.test(lower)) {
    slot = "accessory";
  }

  return {
    name: clean,
    slot,
    description: `Carried field gear from the current chronicle (${clean.toLowerCase()}).`,
    visualDetail: clean.toLowerCase(),
  };
}

function getPresetKind(title: string): "cinder" | "orbital" | "harbor" {
  const lower = title.toLowerCase();
  if (lower.includes("cinder")) return "cinder";
  if (lower.includes("orbital")) return "orbital";
  return "harbor";
}

export function composeAppearanceFromTraits(
  traits: ProtagonistTraits,
  fallbackAppearance?: string
): { appearance: string; visualPrompt: string } {
  const parts: string[] = [];
  const age = traits.age?.trim();
  const build = traits.build?.trim();
  const skinTone = traits.skinTone?.trim();
  const hairStyle = traits.hairStyle?.trim();
  const hairColor = traits.hairColor?.trim();
  const eyes = traits.eyes?.trim();
  const facialFeature = traits.facialFeature?.trim();
  const distinctiveMark = traits.distinctiveMark?.trim();
  const posture = traits.posture?.trim();
  const extraDetails = traits.extraDetails?.trim();

  const intro = [age, build, skinTone].filter(Boolean).join(", ");
  if (intro) parts.push(`${intro} figure`);

  const hair = [hairColor, hairStyle].filter(Boolean).join(" ").trim();
  if (hair) parts.push(hair.toLowerCase());

  if (eyes) parts.push(`${eyes.toLowerCase()} gaze`);
  if (facialFeature && facialFeature.toLowerCase() !== "none") {
    parts.push(facialFeature.toLowerCase());
  }
  if (distinctiveMark && distinctiveMark.toLowerCase() !== "none") {
    parts.push(`distinctive ${distinctiveMark.toLowerCase()}`);
  }
  if (posture) parts.push(`${posture.toLowerCase()} bearing`);
  if (extraDetails) parts.push(extraDetails);

  if (parts.length === 0) {
    const cleanFallback =
      fallbackAppearance?.trim() ||
      "Weathered bearing, sharp watchful eyes, worn dark travel attire.";
    return {
      appearance: cleanFallback,
      visualPrompt: cleanFallback,
    };
  }

  const joined = parts.join(", ");
  const sentence = `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
  return {
    appearance: sentence,
    visualPrompt: joined,
  };
}

export function pickDemoProtagonistPortrait(
  title: string,
  equipped: EquippedLoadout,
  visualHint?: string
): string {
  const hint = `${title} ${equipped.outerwear ?? ""} ${equipped.outfit ?? ""} ${visualHint ?? ""}`.toLowerCase();
  if (/(cinder|velvet|envoy|aristocrat|burgundy|palace|cloak|court|cape)/.test(hint)) {
    return "/demo-art/protagonist-cinder.jpg";
  }
  if (/(orbital|parka|flight|spacer|salvager|suit|goggles|sci-fi|reactor)/.test(hint)) {
    return "/demo-art/protagonist-orbital.jpg";
  }
  if (!equipped.outerwear?.trim()) {
    return "/demo-art/protagonist-harbor-light.jpg";
  }
  const kind = getPresetKind(title);
  if (kind === "cinder") return "/demo-art/protagonist-cinder.jpg";
  if (kind === "orbital") return "/demo-art/protagonist-orbital.jpg";
  return "/demo-art/protagonist-harbor.jpg";
}

export function buildDefaultProtagonist(
  title: string,
  _genre?: string
): ProtagonistProfile {
  const kind = getPresetKind(title);
  if (kind === "cinder") {
    return {
      name: "Envoy Cassian",
      archetype: "Palace Investigator",
      appearance:
        "Poised late-30s court envoy with pale angular features, dark slicked-back hair, and a keen, suspicious gaze.",
      visualPrompt:
        "poised late-30s palace envoy with pale angular features, dark slicked-back hair, keen suspicious gaze, impasto oil painting",
      bodyPortraitUrl: "/demo-art/protagonist-cinder.jpg",
    };
  }
  if (kind === "orbital") {
    return {
      name: "Salvager Rowan",
      archetype: "Deep-Space Technician",
      appearance:
        "Weathered late-30s spacer with tired focused eyes, short messy dark hair, and a faint grease smudge on one cheek.",
      visualPrompt:
        "weathered compact late-30s deep-space salvager with tired focused eyes, short dark messy hair, slight grease smudge on one cheek, impasto oil painting",
      bodyPortraitUrl: "/demo-art/protagonist-orbital.jpg",
    };
  }
  return {
    name: "Inspector Mercer",
    archetype: "Harbor Signal Investigator",
    appearance:
      "Lean middle-aged coastal inspector with weathered features, damp windswept dark hair, tired sharp eyes, and light stubble.",
    visualPrompt:
      "lean middle-aged coastal harbor inspector with weathered face, damp windswept dark hair, tired sharp eyes, slight stubble, impasto oil painting",
    bodyPortraitUrl: "/demo-art/protagonist-harbor.jpg",
  };
}

export function buildDefaultLoadoutForPreset(title: string): {
  equipped: EquippedLoadout;
  itemCatalog: Record<string, EquippableItemMeta>;
  conditionNote: string;
} {
  const kind = getPresetKind(title);
  if (kind === "cinder") {
    const names = [
      "Obsidian Envoy Longcoat",
      "Clockwork Court Tunic",
      "Signet Collar Pin",
      "Wax-Sealed Decree",
      "Brass Keyhole Pick",
    ];
    const itemCatalog: Record<string, EquippableItemMeta> = {};
    for (const n of names) {
      if (DEFAULT_ITEM_CATALOG[n]) itemCatalog[n] = DEFAULT_ITEM_CATALOG[n];
    }
    return {
      equipped: {
        head: null,
        outerwear: "Obsidian Envoy Longcoat",
        outfit: "Clockwork Court Tunic",
        accessory: "Signet Collar Pin",
        rightHand: "Wax-Sealed Decree",
        leftHand: "Brass Keyhole Pick",
      },
      itemCatalog,
      conditionNote: "Candlelit, unruffled, watched by half the court.",
    };
  }
  if (kind === "orbital") {
    const names = [
      "Patched Thermal Parka",
      "Orbital Flight Suit",
      "Diagnostic Slate",
      "Override Fob",
    ];
    const itemCatalog: Record<string, EquippableItemMeta> = {};
    for (const n of names) {
      if (DEFAULT_ITEM_CATALOG[n]) itemCatalog[n] = DEFAULT_ITEM_CATALOG[n];
    }
    return {
      equipped: {
        head: null,
        outerwear: "Patched Thermal Parka",
        outfit: "Orbital Flight Suit",
        accessory: null,
        rightHand: "Diagnostic Slate",
        leftHand: "Override Fob",
      },
      itemCatalog,
      conditionNote: "Fresh out of cold-sleep; pulse steady, fingers numb.",
    };
  }

  const names = [
    "Storm-Waxed Trench Coat",
    "Salt-Knit Wool Sweater",
    "Ochre Signal Scarf",
    "Cracked Brass Receiver",
    "Tide Schedule",
  ];
  const itemCatalog: Record<string, EquippableItemMeta> = {};
  for (const n of names) {
    if (DEFAULT_ITEM_CATALOG[n]) itemCatalog[n] = DEFAULT_ITEM_CATALOG[n];
  }
  return {
    equipped: {
      head: null,
      outerwear: "Storm-Waxed Trench Coat",
      outfit: "Salt-Knit Wool Sweater",
      accessory: "Ochre Signal Scarf",
      rightHand: "Cracked Brass Receiver",
      leftHand: "Tide Schedule",
    },
    itemCatalog,
    conditionNote: "Damp cuffs, salt wind in the collar, sharp eyes.",
  };
}

export function resolveProtagonist(story: Story): ProtagonistProfile {
  const fallback = buildDefaultProtagonist(story.title, story.genre);
  if (!story.protagonist) return fallback;
  return {
    ...fallback,
    ...story.protagonist,
    name: story.protagonist.name?.trim() || fallback.name,
    archetype: story.protagonist.archetype?.trim() || fallback.archetype,
    appearance: story.protagonist.appearance?.trim() || fallback.appearance,
    visualPrompt:
      story.protagonist.visualPrompt?.trim() ||
      story.protagonist.appearance?.trim() ||
      fallback.visualPrompt,
  };
}

export function resolveCharacterLoadout(
  story: Story,
  stateSnapshot: GameState
): {
  equipped: EquippedLoadout;
  itemCatalog: Record<string, EquippableItemMeta>;
  conditionNote: string;
  allOwnedItems: string[];
} {
  const presetDefaults = buildDefaultLoadoutForPreset(story.title);
  const itemCatalog: Record<string, EquippableItemMeta> = {
    ...DEFAULT_ITEM_CATALOG,
    ...presetDefaults.itemCatalog,
    ...(stateSnapshot.itemCatalog ?? {}),
  };

  let equipped: EquippedLoadout;
  if (stateSnapshot.equipped) {
    equipped = {
      head: stateSnapshot.equipped.head ?? null,
      outerwear: stateSnapshot.equipped.outerwear ?? null,
      outfit: stateSnapshot.equipped.outfit ?? null,
      accessory: stateSnapshot.equipped.accessory ?? null,
      leftHand: stateSnapshot.equipped.leftHand ?? null,
      rightHand: stateSnapshot.equipped.rightHand ?? null,
    };
  } else {
    // Legacy save synthesis: keep preset attire and auto-hold the first 1-2 holdable items.
    const holdables = stateSnapshot.inventory.filter((item) => {
      const meta = itemCatalog[item] ?? inferItemMeta(item);
      return meta.slot === "rightHand" || meta.slot === "leftHand";
    });
    const wornFromInv: Partial<EquippedLoadout> = {};
    for (const item of stateSnapshot.inventory) {
      const meta = itemCatalog[item] ?? inferItemMeta(item);
      if (
        meta.slot === "head" ||
        meta.slot === "outerwear" ||
        meta.slot === "outfit" ||
        meta.slot === "accessory"
      ) {
        if (!wornFromInv[meta.slot]) wornFromInv[meta.slot] = item;
      }
    }
    equipped = {
      head: wornFromInv.head ?? presetDefaults.equipped.head ?? null,
      outerwear:
        wornFromInv.outerwear ?? presetDefaults.equipped.outerwear ?? null,
      outfit: wornFromInv.outfit ?? presetDefaults.equipped.outfit ?? null,
      accessory:
        wornFromInv.accessory ?? presetDefaults.equipped.accessory ?? null,
      rightHand:
        holdables[0] ?? presetDefaults.equipped.rightHand ?? null,
      leftHand:
        holdables[1] ??
        (holdables[0] ? null : (presetDefaults.equipped.leftHand ?? null)),
    };
  }

  const ownedSet = new Set<string>(stateSnapshot.inventory);
  for (const val of Object.values(equipped)) {
    if (val && val.trim()) {
      ownedSet.add(val.trim());
    }
  }

  const allOwnedItems = Array.from(ownedSet);
  for (const name of allOwnedItems) {
    if (!itemCatalog[name]) {
      itemCatalog[name] = inferItemMeta(name);
    }
  }

  return {
    equipped,
    itemCatalog,
    conditionNote: stateSnapshot.conditionNote?.trim() || presetDefaults.conditionNote,
    allOwnedItems,
  };
}

export function computeLoadoutSignature(
  protagonist: ProtagonistProfile,
  equipped: EquippedLoadout,
  conditionNote?: string
): string {
  const payload = [
    protagonist.appearance.trim().toLowerCase(),
    protagonist.visualPrompt.trim().toLowerCase(),
    equipped.head ?? "",
    equipped.outerwear ?? "",
    equipped.outfit ?? "",
    equipped.accessory ?? "",
    equipped.leftHand ?? "",
    equipped.rightHand ?? "",
    (conditionNote ?? "").trim().toLowerCase(),
  ].join("|");
  return `sig-${hashString(payload)}`;
}

export function getGearStatBonuses(
  equipped: EquippedLoadout,
  itemCatalog: Record<string, EquippableItemMeta>,
  voices?: StoryVoice[]
): Record<string, number> {
  const list = voices && voices.length > 0 ? voices : CLASSIC_DEFAULT_VOICES;
  const totals: Record<string, number> = {};
  for (const v of list) {
    totals[v.id] = 0;
  }
  const seen = new Set<string>();
  for (const itemName of Object.values(equipped)) {
    if (!itemName || seen.has(itemName)) continue;
    seen.add(itemName);
    const meta = itemCatalog[itemName];
    if (!meta?.statBonuses) continue;
    for (const [stat, delta] of Object.entries(meta.statBonuses)) {
      if (typeof delta === "number" && Number.isFinite(delta)) {
        totals[stat] = (totals[stat] ?? 0) + delta;
      }
    }
  }
  const capped: Record<string, number> = {};
  for (const [stat, total] of Object.entries(totals)) {
    capped[stat] = Math.min(2, total);
  }
  return capped;
}

export function canEquipInSlot(
  itemMeta: EquippableItemMeta,
  targetSlot: EquipmentSlot
): boolean {
  if (targetSlot === "leftHand" || targetSlot === "rightHand") {
    return itemMeta.slot === "leftHand" || itemMeta.slot === "rightHand";
  }
  return itemMeta.slot === targetSlot;
}
