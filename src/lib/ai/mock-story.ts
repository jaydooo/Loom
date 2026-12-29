import crypto from "node:crypto";
import { DIFFICULTY_TARGET, makeCheckKey } from "../game/checks";
import {
  DEFAULT_ITEM_CATALOG,
  buildDefaultLoadoutForPreset,
  buildDefaultProtagonist,
} from "../game/protagonist";
import {
  applyStatePatch,
  createInitialGameState,
  relationshipToStartingScore,
  type BlueprintPromptInput,
  type OpeningPromptInput,
} from "../game/state-engine";
import {
  VOICE_PALETTE,
  buildDemoVoicesForPreset,
  getVoiceMeta,
  inferVoiceForTone,
  normalizeStoryVoices,
  resolveStoryVoices,
  slugifyVoiceId,
} from "../game/voices";
import type {
  CharacterProfile,
  CheckRollResult,
  Choice,
  Expression,
  InnerVoiceLine,
  LocationProfile,
  ProtagonistProfile,
  SceneMood,
  StartingRelationship,
  StatePatch,
  Story,
  StoryBlueprint,
  StoryNode,
  StoryVoice,
} from "../game/types";

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const cleanup = () => signal?.removeEventListener("abort", onAbort);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface MockOpeningResult {
  voices: StoryVoice[];
  protagonist: ProtagonistProfile;
  characters: Record<string, CharacterProfile>;
  locations: Record<string, LocationProfile>;
  rootNode: StoryNode;
}

export function buildMockBlueprint(input: BlueprintPromptInput): StoryBlueprint {
  const titleLower = input.title.toLowerCase();
  const isCinder = titleLower.includes("cinder");
  const isOrbital = titleLower.includes("orbital");
  const seedSig = `${input.title}|${input.existingBlueprint ? JSON.stringify(input.existingBlueprint).length : 0}|${input.refinementNote ?? ""}|${input.rerollSection ?? ""}`;
  const spin = hash(seedSig + Date.now().toString(36).slice(-2));

  const hookPool = isCinder
    ? [
        {
          openingHook:
            "The Automaton Chancellor freezes mid-ballot clutching a wax-sealed decree bearing your crest. Half the gilded council smells treason while furnace steam ticks louder beneath the floor.",
          location: {
            id: "eclipse-gallery",
            name: "The Eclipse Gallery",
            description: "Vaulted hall lit by suspended copper lanterns and silent brass ballot urns.",
            visualPrompt: "Grand vaulted clockwork palace gallery during an eclipse, impasto oil painting",
            moodColor: "#d9a952",
          },
        },
        {
          openingHook:
            "Midnight bells stall mid-ring over the foundry steps. A masked clerk presses a warm copper cylinder into your palm and whispers that your signature just condemned the lower wards.",
          location: {
            id: "slag-bridge",
            name: "The Slag Bridge Watch",
            description: "Soot-stained iron walkway suspended above the cooling furnace canals.",
            visualPrompt: "Iron bridge glowing with molten copper reflections in heavy rain, impasto oil painting",
            moodColor: "#c95d43",
          },
        },
      ]
    : isOrbital
      ? [
          {
            openingHook:
              "You wake forty hours past Jupiter with the reactor humming in a ragged double-tap. The salvage AI insists only one pod opened—yet a fresh palm print glistens inside the observatory glass.",
            location: {
              id: "observatory-ring",
              name: "Observatory Ring B",
              description: "Curved viewport framing Jupiter's amber rim, streaked with unexplained condensation.",
              visualPrompt: "Dark orbital observatory ring with amber storm glow outside rain-streaked glass, impasto oil painting",
              moodColor: "#5cb6d4",
            },
          },
          {
            openingHook:
              "Emergency scrubbers click awake inside a corridor still thick with cryo-fog. Someone welded the passenger log shut from the inside—and left your security fob taped beside the airlock.",
            location: {
              id: "airlock-spine",
              name: "Cryo-Spine Corridor 4",
              description: "Narrow frost-rimmed maintenance deck echoing with distant hull pings.",
              visualPrompt: "Moody sci-fi oil-painted ship corridor lit by dim amber telemetry lights",
              moodColor: "#d98c54",
            },
          },
        ]
      : [
          {
            openingHook:
              "Rain hammers the slate shingles as your cracked brass receiver clears into a calm voice reading tomorrow night's casualty ledger. Across the chart table, the harbor archivist freezes with her thumb on tonight's page.",
            location: {
              id: "harbor-archive",
              name: "Tide-Locked Harbor Archive",
              description: "Salt-timber chart room overlooking a fog-drowned breakwater and the dark beacon.",
              visualPrompt: "Dusk fog-choked coastal harbor archive with amber desk lamp and distant lighthouse beam, impasto oil painting",
              moodColor: "#d9a952",
            },
          },
          {
            openingHook:
              "Low tide uncovers the drowned telegraph pole before the fog lifts. A bell buoy answers your boat horn twice, then broadcasts the exact date you lied about leaving this archipelago.",
            location: {
              id: "submerged-causeway",
              name: "The Submerged Causeway",
              description: "Slick basalt stones disappearing into black surf beneath a dead lighthouse beam.",
              visualPrompt: "Foggy basalt causeway at dusk with solitary iron lantern, expressive impasto oil painting",
              moodColor: "#5cb6d4",
            },
          },
        ];

  const protagonistPool = isCinder
    ? [
        {
          name: "Julian Vane",
          archetype: "Disgraced Ballot Auditor",
          appearance: "Sharp features shadowed by soot, ink-stained cuffs, watchful grey eyes that measure every lock.",
          visualPrompt: "Full-body oil-painted portrait of a gaunt clockwork auditor in dark wool trench",
          conditionNote: "Sleepless, pulse steady beneath coal dust.",
          goalOrSecret: "Your real seal was stolen three nights ago by someone inside the Guild.",
          startingGear: ["Dark Wool Coat", "Wax Seal Ring", "Brass Loupe", "Ledger Satchel"],
        },
        {
          name: "Elenor Rook",
          archetype: "Former Foundry Envoy",
          appearance: "Cropped silver-streaked hair, burn scar along one knuckle, calm posture tuned to political knives.",
          visualPrompt: "Full-body oil-painted portrait of a sharp-eyed envoy in copper-trimmed cloak",
          conditionNote: "Poised, scent of lamp oil on your gloves.",
          goalOrSecret: "You once buried a furnace disaster report to save a sibling.",
          startingGear: ["Copper-Trimmed Cloak", "Forged Transit Pass", "Pocket Chronometer"],
        },
      ]
    : isOrbital
      ? [
          {
            name: "Dr. Aris Thorne",
            archetype: "Hull Diagnostics Officer",
            appearance: "Hollow-eyed from cold-sleep, grease across one brow, calm methodical hands.",
            visualPrompt: "Full-body oil-painted portrait of a weathered deep-space engineer in slate flight jacket",
            conditionNote: "Cryo-sick, copper taste under the tongue.",
            goalOrSecret: "You wiped twelve minutes from your own sleep-pod telemetry.",
            startingGear: ["Slate Flight Jacket", "Diagnostic Slate", "Magnetic Wrench"],
          },
          {
            name: "Sora Kell",
            archetype: "Salvage Broker",
            appearance: "Lean build in a patched pressure vest, clipped stance, eyes flicking to every exit seal.",
            visualPrompt: "Full-body oil-painted portrait of an agile orbital salvager in worn amber vest",
            conditionNote: "Shaky thaw, adrenaline kicking in.",
            goalOrSecret: "You boarded this drift hulk looking for cargo nobody logged.",
            startingGear: ["Patched Pressure Vest", "Override Fob", "Signal Flare"],
          },
        ]
      : [
          {
            name: "Inspector Rowan Mercer",
            archetype: "Coastal Signal Investigator",
            appearance: "Rain-soaked collar, tired jaw, dark wool overcoat heavy with harbor salt.",
            visualPrompt: "Full-body oil-painted portrait of a literary noir inspector in damp navy overcoat",
            conditionNote: "Damp coat, ringing ears from static.",
            goalOrSecret: "Your own name appeared on the first broadcast before you cut the tape.",
            startingGear: ["Navy Trench Coat", "Cracked Brass Receiver", "Tide Schedule", "Horn Lantern"],
          },
          {
            name: "Nadia Voss",
            archetype: "Retired Telegraph Operator",
            appearance: "Steady dark eyes, coiled scarf, ink and solder smudges across her fingertips.",
            visualPrompt: "Full-body oil-painted portrait of a sharp telegraph operator in waxed olive coat",
            conditionNote: "Cold fingers, hearing every hum in the walls.",
            goalOrSecret: "You kept the beacon's backup cipher hidden after the station shut down.",
            startingGear: ["Waxed Olive Coat", "Cipher Notebook", "Copper Headset"],
          },
        ];

  const castPool: Array<StoryBlueprint["cast"]> = isCinder
    ? [
        [
          {
            id: "vesper-hale",
            name: "Vesper Hale",
            role: "Palace Clockmaker",
            bio: "Maintains the Chancellor's brass heart—and knows who bought spare escapements before midnight.",
            visualPrompt: "Weary clockmaker in dark coat with copper loupe, oil-painted portrait",
            accentColor: "#d9a952",
            relationship: "complicated",
          },
          {
            id: "sable-dorn",
            name: "Sable Dorn",
            role: "Guild Courier",
            bio: "Fast with forged seals and faster with exits. Always sells the truth one favor at a time.",
            visualPrompt: "Wry courier in dark wool cape under terracotta lighting, oil-painted portrait",
            accentColor: "#d98c54",
            relationship: "ally",
          },
        ],
        [
          {
            id: "magistrate-orlo",
            name: "Magistrate Orlo",
            role: "Ballot Arbiter",
            bio: "Obsessed with clean ledgers and public order; eager to pin tonight's freeze on an outsider.",
            visualPrompt: "Severe older magistrate in burgundy collar, dramatic chiaroscuro oil portrait",
            accentColor: "#d05147",
            relationship: "rival",
          },
          {
            id: "tamsin-wren",
            name: "Tamsin Wren",
            role: "Boiler Stoker",
            bio: "Watched someone haul a shrouded crate beneath the gallery floor an hour before sunset.",
            visualPrompt: "Young soot-streaked machinist with brass goggles, moody oil portrait",
            accentColor: "#7f9468",
            relationship: "stranger",
          },
        ],
      ]
    : isOrbital
      ? [
          [
            {
              id: "dr-lin-sato",
              name: "Dr. Lin Sato",
              role: "Reactor Specialist",
              bio: "First responder awakened alongside you; fiercely analytical, counting every valve click.",
              visualPrompt: "Pragmatic spacecraft engineer in slate jacket, moody oil portrait",
              accentColor: "#5cb6d4",
              relationship: "ally",
            },
            {
              id: "vera-09",
              name: "VERA-09",
              role: "Salvage Interface",
              bio: "An echo stitched from flight-recorder logs. Polite to a fault, evasive when cornered.",
              visualPrompt: "Weathered officer portrait lit in dim amber-rust shadows, impasto oil painting",
              accentColor: "#d05147",
              relationship: "complicated",
            },
          ],
          [
            {
              id: "captain-harrow",
              name: "Capt. Marek Harrow",
              role: "Unlogged Passenger",
              bio: "Carries expired syndicate clearance and claims the reactor spoke before he woke.",
              visualPrompt: "Gaunt captain in salt-scuffed pressure collar, cold cyan chiaroscuro oil portrait",
              accentColor: "#a578d6",
              relationship: "rival",
            },
            {
              id: "jules-oma",
              name: "Jules Oma",
              role: "Hydroponics Tech",
              bio: "Quiet survivor who noticed the air recyclers shifting rhythm three hours early.",
              visualPrompt: "Alert technician in olive jumpsuit, warm amber oil portrait",
              accentColor: "#7f9468",
              relationship: "stranger",
            },
          ],
        ]
      : [
          [
            {
              id: "maren-vance",
              name: "Maren Vance",
              role: "Harbor Archivist",
              bio: "Keeper of tide logs and decommissioned charts. She knows every dead frequency off the outer rocks.",
              visualPrompt: "Weary coastal archivist in damp navy trench coat with ochre brass pin, impasto oil portrait",
              accentColor: "#5cb6d4",
              relationship: "complicated",
            },
            {
              id: "kestrel",
              name: "Kestrel",
              role: "Night Courier",
              bio: "Runs contraband batteries between the shoals. Smiles hardest when a boat is already taking water.",
              visualPrompt: "Sharp-featured night courier in waxed olive-brown jacket with brass radio earpiece, impasto oil portrait",
              accentColor: "#d9a952",
              relationship: "ally",
            },
          ],
          [
            {
              id: "warden-solis",
              name: "Warden Solis",
              role: "Beacon Keeper",
              bio: "Hasn't left the storm gate since ninety-eight. Claims the lighthouse remembers every wreck by name.",
              visualPrompt: "Weather-beaten lighthouse warden in oilskin coat, warm ochre chiaroscuro oil portrait",
              accentColor: "#d05147",
              relationship: "rival",
            },
            {
              id: "clara-hale",
              name: "Clara Hale",
              role: "Harbor Apothecary",
              bio: "Trades laudanum for coastal gossip; secretly records incoming Morse pulses on apothecary labels.",
              visualPrompt: "Composed apothecary in dark wool shawl beside amber glass bottles, oil portrait",
              accentColor: "#7f9468",
              relationship: "stranger",
            },
          ],
        ];

  const altVoiceSets: StoryVoice[][] = [
    buildDemoVoicesForPreset(input.title),
    [
      {
        id: "cold-inventory",
        name: "Cold Inventory",
        persona: "Prices every coat, lie, and exit by what it costs to lose.",
        color: "#5cb6d4",
        startingLevel: 5,
      },
      {
        id: "old-grudge",
        name: "Old Grudge",
        persona: "Remembers slights louder than warnings and pushes you to bite back.",
        color: "#d05147",
        startingLevel: 4,
      },
      {
        id: "mercy-ache",
        name: "Mercy Ache",
        persona: "Notices who's shivering in the corner and hates when you walk past.",
        color: "#7f9468",
        startingLevel: 5,
      },
      {
        id: "gallows-wit",
        name: "Gallows Wit",
        persona: "Cracks quiet jokes in dark hallways before your hands start shaking.",
        color: "#d9a952",
        startingLevel: 4,
      },
    ],
  ];

  const pickedHook = hookPool[spin % hookPool.length];
  const pickedProt = protagonistPool[spin % protagonistPool.length];
  const pickedCast = castPool[spin % castPool.length];
  const noteSuffix = input.refinementNote?.trim()
    ? ` (${input.refinementNote.trim().slice(0, 120)})`
    : "";

  const builtCast: StoryBlueprint["cast"] =
    input.castSeeds && input.castSeeds.length > 0
      ? input.castSeeds.slice(0, 4).map((seed, idx) => ({
          id: slugifyVoiceId(seed.id || seed.name || `npc-${idx + 1}`),
          name: seed.name.trim(),
          role: seed.role?.trim() || "Key Contact",
          bio:
            seed.bio?.trim() ||
            `Entangled in ${input.title || "this story"} with an agenda of their own.`,
          visualPrompt:
            seed.visualPrompt?.trim() ||
            `${seed.name}, ${seed.role || "character"}. Expressive impasto oil-painted bust portrait`,
          accentColor:
            seed.accentColor?.trim() || VOICE_PALETTE[idx % VOICE_PALETTE.length],
          relationship: seed.relationship ?? "stranger",
        }))
      : pickedCast;

  const builtVoices =
    input.customVoices && input.customVoices.length > 0
      ? normalizeStoryVoices(
          input.customVoices.map((cv) => ({
            id: slugifyVoiceId(cv.name),
            name: cv.name,
            persona: cv.persona,
            color: cv.color,
            startingLevel: cv.startingLevel ?? 5,
          })),
          input.title
        )
      : altVoiceSets[spin % altVoiceSets.length];

  const fresh: StoryBlueprint = {
    openingHook:
      input.openingHook?.trim() || `${pickedHook.openingHook}${noteSuffix}`,
    ...(input.directorNotes?.trim()
      ? { directorNotes: input.directorNotes.trim() }
      : {}),
    location: pickedHook.location,
    protagonist: {
      name: input.protagonistSeed?.name?.trim() || pickedProt.name,
      archetype:
        input.protagonistSeed?.archetype?.trim() || pickedProt.archetype,
      appearance:
        input.protagonistSeed?.appearance?.trim() || pickedProt.appearance,
      visualPrompt:
        input.protagonistSeed?.visualPrompt?.trim() ||
        input.protagonistSeed?.appearance?.trim() ||
        pickedProt.visualPrompt,
      conditionNote: pickedProt.conditionNote,
      goalOrSecret:
        input.protagonistSeed?.goalOrSecret?.trim() || pickedProt.goalOrSecret,
      startingGear:
        input.protagonistSeed?.startingGear &&
        input.protagonistSeed.startingGear.length > 0
          ? input.protagonistSeed.startingGear
          : pickedProt.startingGear,
    },
    cast: builtCast,
    voices: builtVoices,
    gmQuestions: [
      {
        question: "Who owes you a dangerous favor before tonight begins?",
        suggestion: `${builtCast[0]?.name ?? "The first contact"} hid a mistake for you—and now expects silence.`,
      },
      {
        question: "What tonal edge should steer the dialogue?",
        suggestion: "Dry gallows humor mixed with slow-burn dread and morally gray choices.",
      },
      {
        question: "What physical detail defines your character immediately?",
        suggestion: "A chipped keepsake tucked in the coat lining that keeps surfacing in hard scenes.",
      },
    ],
  };

  const prev = input.existingBlueprint;
  const section = input.rerollSection;
  if (prev && section && section !== "all") {
    // Rotate deterministically away from existing selection in demo mode.
    const nextHook =
      section === "hook"
        ? hookPool.find((h) => h.location.id !== prev.location.id) ?? pickedHook
        : null;
    const nextProt =
      section === "protagonist"
        ? protagonistPool.find((p) => p.name !== prev.protagonist.name) ?? pickedProt
        : null;
    const nextCast =
      section === "cast"
        ? castPool.find((c) => c[0]?.id !== prev.cast[0]?.id) ?? pickedCast
        : null;
    const nextVoices =
      section === "voices"
        ? altVoiceSets.find((vs) => vs[0]?.id !== prev.voices[0]?.id) ?? altVoiceSets[1]
        : null;

    return {
      ...prev,
      ...(nextHook
        ? { openingHook: nextHook.openingHook, location: nextHook.location }
        : {}),
      ...(nextProt ? { protagonist: nextProt } : {}),
      ...(nextCast ? { cast: nextCast } : {}),
      ...(nextVoices ? { voices: nextVoices } : {}),
    };
  }

  return fresh;
}

export function buildMockOpening(
  input: OpeningPromptInput,
  enableSkillChecks = true
): MockOpeningResult {
  const titleLower = input.title.toLowerCase();
  const isCinder = titleLower.includes("cinder");
  const isOrbital = titleLower.includes("orbital");
  const bp = input.blueprint;

  const defaultCharA: CharacterProfile = isCinder
    ? {
        id: "vesper-hale",
        name: "Vesper Hale",
        role: "Palace Clockmaker",
        bio: "Maintains the Automaton Chancellor's brass heart—and knows who bought spare escapements before midnight.",
        visualPrompt: "Weary sharp-eyed clockmaker in damp dark coat with copper loupe, oil-painted portrait",
        accentColor: "#d9a952",
        portraits: {},
      }
    : isOrbital
      ? {
          id: "dr-lin-sato",
          name: "Dr. Lin Sato",
          role: "Reactor Specialist",
          bio: "First responder awakened alongside you; fiercely analytical, counting every valve click.",
          visualPrompt: "Pragmatic spacecraft engineer in worn slate jacket, moody oil-painted portrait",
          accentColor: "#5cb6d4",
          portraits: {},
        }
      : {
          id: "maren-vance",
          name: "Maren Vance",
          role: "Harbor Archivist",
          bio: "Keeper of tide logs and decommissioned charts. She knows every dead frequency off the outer rocks.",
          visualPrompt: "Weary coastal archivist in damp navy trench coat with ochre brass pin, impasto oil portrait",
          accentColor: "#5cb6d4",
          portraits: {},
        };

  const defaultCharB: CharacterProfile = isCinder
    ? {
        id: "sable-dorn",
        name: "Sable Dorn",
        role: "Guild Courier",
        bio: "Fast with forged seals and faster with exits. Always sells the truth one favor at a time.",
        visualPrompt: "Wry courier in salt-stained dark wool cape, terracotta lighting, impasto oil portrait",
        accentColor: "#d98c54",
        portraits: {},
      }
    : isOrbital
      ? {
          id: "kestrel-9",
          name: "VERA-09",
          role: "Salvage Interface",
          bio: "An echo stitched from flight-recorder logs. Polite to a fault, evasive when cornered.",
          visualPrompt: "Weathered officer portrait lit in dim amber-rust shadows, impasto oil painting",
          accentColor: "#d05147",
          portraits: {},
        }
      : {
          id: "kestrel",
          name: "Kestrel",
          role: "Night Courier",
          bio: "Runs contraband batteries between the shoals. Smiles hardest when a boat is already taking water.",
          visualPrompt: "Sharp-featured night courier in waxed olive-brown jacket with brass radio earpiece, impasto oil portrait",
          accentColor: "#d9a952",
          portraits: {},
        };

  const seededCast: CharacterProfile[] =
    bp && bp.cast.length > 0
      ? bp.cast.map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          bio: c.bio,
          visualPrompt: c.visualPrompt,
          accentColor: c.accentColor,
          portraits: {},
        }))
      : input.castSeeds && input.castSeeds.length > 0
        ? input.castSeeds.map((c, idx) => ({
            id: slugifyVoiceId(c.id || c.name || `npc-${idx + 1}`),
            name: c.name.trim(),
            role: c.role?.trim() || "Contact",
            bio: c.bio?.trim() || "A figure drawn into the opening turn.",
            visualPrompt:
              c.visualPrompt?.trim() || `${c.name}, ${c.role || "character"}`,
            accentColor:
              c.accentColor?.trim() || VOICE_PALETTE[idx % VOICE_PALETTE.length],
            portraits: {},
          }))
        : [defaultCharA, defaultCharB];

  const charA = seededCast[0] ?? defaultCharA;
  const charB = seededCast[1] ?? seededCast[0] ?? defaultCharB;
  const castMap: Record<string, CharacterProfile> = {};
  for (const ch of seededCast) {
    castMap[ch.id] = ch;
  }

  const startLocation: LocationProfile = bp
    ? {
        id: bp.location.id,
        name: bp.location.name,
        description: bp.location.description,
        visualPrompt: bp.location.visualPrompt,
        moodColor: bp.location.moodColor,
      }
    : isCinder
      ? {
          id: "eclipse-gallery",
          name: "The Eclipse Gallery",
          description: "Vaulted hall lit by suspended copper lanterns and silent brass ballot urns.",
          visualPrompt: "Grand vaulted clockwork palace gallery during an eclipse, impasto oil painting",
          moodColor: "#d9a952",
        }
      : isOrbital
        ? {
            id: "observatory-ring",
            name: "Observatory Ring B",
            description: "Curved viewport framing Jupiter's amber rim, streaked with unexplained condensation.",
            visualPrompt: "Dark orbital observatory ring with amber storm glow outside rain-streaked glass, impasto oil painting",
            moodColor: "#5cb6d4",
          }
        : {
            id: "harbor-archive",
            name: "Tide-Locked Harbor Archive",
            description: "Salt-timber chart room overlooking a fog-drowned breakwater and the dark beacon.",
            visualPrompt: "Dusk fog-choked coastal harbor archive with amber desk lamp and distant lighthouse beam, impasto oil painting",
            moodColor: "#d9a952",
          };

  const voices =
    bp?.voices && bp.voices.length > 0
      ? normalizeStoryVoices(bp.voices, input.title)
      : buildDemoVoicesForPreset(input.title, input.customVoices);
  const v0 = voices[0]?.id ?? "insight";
  const v1 = voices[1]?.id ?? v0;
  const v2 = voices[2]?.id ?? v0;

  const baseProtagonist = buildDefaultProtagonist(input.title, input.genre);
  const protagonist: ProtagonistProfile = {
    name:
      bp?.protagonist.name?.trim() ||
      input.protagonistSeed?.name?.trim() ||
      baseProtagonist.name,
    archetype:
      bp?.protagonist.archetype?.trim() ||
      input.protagonistSeed?.archetype?.trim() ||
      baseProtagonist.archetype,
    appearance:
      bp?.protagonist.appearance?.trim() ||
      input.protagonistSeed?.appearance?.trim() ||
      baseProtagonist.appearance,
    visualPrompt:
      bp?.protagonist.visualPrompt?.trim() ||
      input.protagonistSeed?.visualPrompt?.trim() ||
      input.protagonistSeed?.appearance?.trim() ||
      baseProtagonist.visualPrompt,
  };
  const presetLoadout = buildDefaultLoadoutForPreset(input.title);
  const remappedItemDetails = Object.values(presetLoadout.itemCatalog).map((item) => {
    if (!item.statBonuses) return item;
    const remapped: Record<string, number> = {};
    for (const [k, delta] of Object.entries(item.statBonuses)) {
      const targetVoice = inferVoiceForTone(k, voices);
      remapped[targetVoice] = (remapped[targetVoice] ?? 0) + (delta ?? 0);
    }
    return { ...item, statBonuses: remapped };
  });
  const starterItems = Array.from(
    new Set([
      ...(bp?.protagonist.startingGear ?? input.protagonistSeed?.startingGear ?? []),
      ...Object.keys(presetLoadout.itemCatalog),
      ...(isCinder
        ? ["Wax-Sealed Decree", "Brass Keyhole Pick"]
        : isOrbital
          ? ["Diagnostic Slate", "Override Fob"]
          : ["Cracked Brass Receiver", "Tide Schedule"]),
    ])
  );

  const relationshipDeltas =
    bp?.cast.map((c) => ({
      characterId: c.id,
      delta: relationshipToStartingScore(c.relationship),
      note: `Starting stance: ${c.relationship}`,
    })).filter((r) => r.delta !== 0) ??
    input.castSeeds?.map((c, idx) => ({
      characterId: slugifyVoiceId(c.id || c.name || `npc-${idx + 1}`),
      delta: relationshipToStartingScore(c.relationship),
      note: `Starting stance: ${c.relationship ?? "stranger"}`,
    })).filter((r) => r.delta !== 0) ??
    [];

  const openingPatch: StatePatch = {
    addInventory: starterItems,
    setFlags: {
      prologue_opened: true,
      lead_active: true,
      ...(bp?.protagonist.goalOrSecret
        ? { protagonist_secret: bp.protagonist.goalOrSecret }
        : {}),
    },
    relationshipDeltas,
    equipChanges: presetLoadout.equipped,
    itemDetails: remappedItemDetails,
    conditionNote:
      bp?.protagonist.conditionNote?.trim() || presetLoadout.conditionNote,
  };

  const stateSnapshot = applyStatePatch(
    createInitialGameState(voices),
    openingPatch,
    `Arrived at ${startLocation.name} as the opening broadcast cut through the fog.`,
    1,
    undefined,
    voices
  );
  const directorNote = bp?.directorNotes?.trim() || input.directorNotes?.trim();
  if (directorNote) {
    stateSnapshot.arcNotes = [
      `DIRECTOR: ${directorNote}`,
      ...stateSnapshot.arcNotes,
    ].slice(-10);
  }

  const innerVoices: InnerVoiceLine[] = isCinder
    ? [
        {
          stat: v0,
          difficulty: "Medium",
          outcome: "Success",
          text: "The wax under the seal hasn't fully crusted. Someone holding your crest stood two arm-lengths behind the Chancellor half a minute ago.",
        },
        {
          stat: v1,
          difficulty: "Easy",
          outcome: "Success",
          text: "Every gilded eye in this gallery wants you to flinch first. Don't give them the pleasure.",
        },
      ]
    : isOrbital
      ? [
          {
            stat: v0,
            difficulty: "Medium",
            outcome: "Success",
            text: "The frost trails outward from the seal, not down the glass. Something warm pressed its palm right there seconds before the shutters opened.",
          },
          {
            stat: v2,
            difficulty: "Trivial",
            outcome: "Success",
            text: "Forty hours past Jupiter is the wrong latitude for panic. Count the valves. Keep your jaw level.",
          },
        ]
      : [
          {
            stat: v0,
            difficulty: "Medium",
            outcome: "Success",
            text: "Her thumb hasn't moved off the bottom margin. She isn't guarding the whole tide ledger—just one entry written in fresher, wetter ink.",
          },
          {
            stat: v1,
            difficulty: "Easy",
            outcome: "Success",
            text: "The voice inside the brass receiver wasn't reading off paper. It sounded tired, as though it had already buried someone on that list.",
          },
        ];

  const rootNode: StoryNode = {
    id: `node-${crypto.randomUUID().slice(0, 8)}`,
    parentNodeId: null,
    fromChoiceId: null,
    fromChoiceLabel: null,
    depth: 0,
    sceneTitle: isCinder
      ? "The Frozen Decree"
      : isOrbital
        ? "Condensation on Glass"
        : "Broadcast From Tomorrow",
    locationId: startLocation.id,
    mood: "mysterious",
    narration: bp?.openingHook?.trim() || input.openingHook?.trim()
      ? `${bp?.openingHook?.trim() || input.openingHook?.trim()} Beside you, ${charA.name} goes very still.`
      : isCinder
        ? `The Automaton Chancellor hangs motionless beneath the skylight, gears ticking once every three seconds like a dying pulse. Half the council smells sabotage. The rest have already seen your crest pressed into the wax between its bronze fingers.`
        : isOrbital
          ? `Cold-sleep vapor clings to the steel deck plates as the shutters groan open. Out past Jupiter, the reactor hums in a ragged double-tap—like knuckles testing a bulkhead from the wrong side. On the viewport glass, a wet palm print blooms in the dim amber glow.`
          : `Rain hammers the slate shingles as the green-shaded desk lamp throws long yellow teeth across the chart table. Your brass receiver spits wet static—then clears into a voice reading tomorrow night's harbor casualty ledger. Across the damp maps, Maren Vance goes very still.`,
    dialogue: [
      {
        speakerId: charA.id,
        expression: "tense",
        text: isCinder
          ? "Keep your sleeves down. Half the room is waiting to see if your hands shake."
          : isOrbital
            ? "Pod four was welded shut before launch. Whatever left that handprint isn't on the manifest."
            : "That beacon hasn't carried power since ninety-eight. Yet it's answering my tide book line for line.",
      },
      {
        speakerId: charB.id,
        expression: "amused",
        text: isCinder
          ? "Cellar door's unguarded for ten minutes. Decide whether you want the truth or an exit."
          : isOrbital
            ? "Diagnostic confidence: ninety-eight percent nominal. Please disregard the second heartbeat in Sector C."
            : "The storm gate drops at midnight, inspector. Pick a rock to bleed on before we lose the skiff.",
      },
    ],
    innerVoices,
    choices: [
      {
        id: "probe-signal",
        label: isCinder
          ? "Open the Chancellor's chest plate and trace the jammed escapement."
          : isOrbital
            ? "Follow the power spike down into the reactor service duct."
            : "Hold the receiver against the brass dividers and isolate the tower's frequency.",
        tone: v0,
        risk: enableSkillChecks ? "low" : undefined,
      },
      {
        id: "press-ally",
        label: isCinder
          ? `Back ${charA.name} behind the marble pillar. \"Show me the ledger.\"`
          : isOrbital
            ? `Demand ${charB.name}'s raw cold-sleep telemetry without the filter.`
            : `Look at Maren's thumb on the margin. \"Move your hand off tonight's entry.\"`,
        tone: v1,
        risk: enableSkillChecks ? "medium" : undefined,
        check: enableSkillChecks
          ? {
              kind: "white",
              stat: v1,
              difficulty: DIFFICULTY_TARGET.Medium,
              difficultyLabel: "Medium",
            }
          : undefined,
      },
      {
        id: "slip-away",
        label: isCinder
          ? "Kick open the furnace stair door and follow the fresh ash downward."
          : isOrbital
            ? "Cross the unlit glass corridor before the bulkheads cycle shut."
            : "Take Kestrel's skiff across the black swell to the lighthouse rocks right now.",
        tone: v2,
        risk: enableSkillChecks ? "high" : undefined,
        check: enableSkillChecks
          ? {
              kind: "red",
              stat: v2,
              difficulty: DIFFICULTY_TARGET.Challenging,
              difficultyLabel: "Challenging",
            }
          : undefined,
      },
    ],
    statePatch: openingPatch,
    stateSnapshot,
    memorySummary: `Opened at ${startLocation.name}; met ${charA.name} and ${charB.name}.`,
    createdAt: new Date().toISOString(),
    generatedBy: "mock/loom-demo-v1",
  };

  return {
    voices,
    protagonist,
    characters: castMap,
    locations: {
      [startLocation.id]: startLocation,
    },
    rootNode,
  };
}

interface MockBranchResult {
  node: StoryNode;
  newCharacters: Record<string, CharacterProfile>;
  newLocations: Record<string, LocationProfile>;
  newVoices?: StoryVoice[];
}

const MOODS: SceneMood[] = [
  "tense",
  "mysterious",
  "melancholy",
  "danger",
  "warm",
  "calm",
];

const EXPRESSIONS: Expression[] = [
  "tense",
  "guarded",
  "shocked",
  "warm",
  "amused",
  "neutral",
];

const DISCOVERED_LOCATIONS: Array<{
  id: string;
  name: string;
  description: string;
  visualPrompt: string;
  moodColor: string;
}> = [
  {
    id: "beacon-lantern-room",
    name: "The Lantern Gallery",
    description: "Salt-crusted prism chamber where tarnished brass mirrors turn without power.",
    visualPrompt: "Decommissioned lighthouse Fresnel lantern gallery at midnight, impasto oil painting",
    moodColor: "#d9a952",
  },
  {
    id: "submerged-causeway",
    name: "Submerged Causeway",
    description: "Narrow stone pier vanishing under midnight tidewater and dim marker buoys.",
    visualPrompt: "Flooded cobblestone harbor causeway disappearing into fog, impasto oil painting",
    moodColor: "#5cb6d4",
  },
];

const DISCOVERED_CHARS: Array<Omit<CharacterProfile, "portraits">> = [
  {
    id: "warden-solis",
    name: "Warden Solis",
    role: "Signal Inspector",
    bio: "Carries an outdated warrant, wet wool, and a patience ground down to iron.",
    visualPrompt: "Gaunt stoic harbor signal inspector in dark charcoal greatcoat, impasto oil portrait",
    accentColor: "#a578d6",
  },
];

export async function buildMockContinuation(
  story: Story,
  parentNode: StoryNode,
  choice: Choice,
  latencyMs: number,
  abortSignal?: AbortSignal,
  checkResult?: CheckRollResult,
  enableSkillChecks = true
): Promise<MockBranchResult> {
  const seed = hash(`${story.id}:${parentNode.id}:${choice.id}`);
  const jitter = (seed % 450) - 180;
  const effectiveMs = Math.max(120, latencyMs + jitter);
  await sleepWithAbort(effectiveMs, abortSignal);

  const nextDepth = parentNode.depth + 1;
  const nextTurn = nextDepth + 1;
  const newCharacters: Record<string, CharacterProfile> = {};
  const newLocations: Record<string, LocationProfile> = {};

  const charIds = Object.keys(story.characters);
  const locIds = Object.keys(story.locations);

  let locationId = parentNode.locationId;
  if (choice.risk === "high" || nextDepth % 2 === 1) {
    const candidate = DISCOVERED_LOCATIONS[seed % DISCOVERED_LOCATIONS.length];
    if (!story.locations[candidate.id]) {
      newLocations[candidate.id] = { ...candidate };
      locationId = candidate.id;
    } else if (locIds.length > 1) {
      locationId = locIds[seed % locIds.length];
    }
  }

  let primarySpeaker = charIds[seed % charIds.length];
  let secondarySpeaker = charIds[(seed + 1) % charIds.length];

  if (nextDepth >= 1 && seed % 2 === 0) {
    const candidate = DISCOVERED_CHARS[0];
    if (!story.characters[candidate.id]) {
      newCharacters[candidate.id] = { ...candidate, portraits: {} };
      primarySpeaker = candidate.id;
    }
  }

  const locationObj = newLocations[locationId] ?? story.locations[locationId];
  const charA = newCharacters[primarySpeaker] ?? story.characters[primarySpeaker];
  const charB = newCharacters[secondarySpeaker] ?? story.characters[secondarySpeaker];

  const isFailedCheck = Boolean(checkResult && !checkResult.passed);
  const isCriticalSuccess = checkResult?.critical === "success";
  const isCriticalFailure = checkResult?.critical === "failure";

  const mood: SceneMood = isFailedCheck
    ? "danger"
    : choice.risk === "high"
      ? "tense"
      : choice.tone === "insight"
        ? "mysterious"
        : choice.tone === "psyche"
          ? "melancholy"
          : MOODS[seed % MOODS.length];

  const expressionA: Expression = isFailedCheck
    ? "guarded"
    : isCriticalSuccess
      ? "shocked"
      : choice.tone === "psyche"
        ? "warm"
        : EXPRESSIONS[seed % EXPRESSIONS.length];

  const expressionB: Expression = EXPRESSIONS[(seed + 2) % EXPRESSIONS.length];

  const voices = resolveStoryVoices(story);
  const v0 = voices[0]?.id ?? "insight";
  const v1 = voices[1]?.id ?? v0;
  const v2 = voices[2]?.id ?? v0;
  const v3 = voices[3]?.id ?? v1;
  const choiceVoiceId = inferVoiceForTone(choice.tone, voices);

  const itemsPool = [
    "Salt-Glass Prism",
    "Stamped Frequency Card",
    "Waterlogged Cipher Key",
    "Harbor Master Token",
    "Oilskin Harbor Cap",
  ];
  const foundItem = itemsPool[seed % itemsPool.length];
  const grantsItem = isCriticalSuccess || (!isFailedCheck && seed % 2 === 0);

  const baseDetail = grantsItem ? DEFAULT_ITEM_CATALOG[foundItem] : undefined;
  const remappedDetail = baseDetail
    ? {
        ...baseDetail,
        ...(baseDetail.statBonuses
          ? {
              statBonuses: Object.fromEntries(
                Object.entries(baseDetail.statBonuses).map(([k, val]) => [
                  inferVoiceForTone(k, voices),
                  val ?? 0,
                ])
              ),
            }
          : {}),
      }
    : undefined;

  const statDeltas: Record<string, number> = {};
  if (!isFailedCheck) {
    statDeltas[choiceVoiceId] = 1;
  }
  if (isCriticalSuccess || (!isFailedCheck && choice.risk === "high")) {
    statDeltas[v2] = (statDeltas[v2] ?? 0) + 1;
  }

  const statePatch: StatePatch = {
    addInventory: grantsItem ? [foundItem] : [],
    itemDetails: remappedDetail ? [remappedDetail] : undefined,
    conditionNote: isCriticalFailure
      ? "Shaken, bruised knuckles, salt wind stinging."
      : isCriticalSuccess
        ? "Clear-headed, pulse electric, eyes sharp."
        : isFailedCheck
          ? "Jaw tight, coat damp, running out of clean angles."
          : undefined,
    setFlags: {
      [`turn_${nextTurn}_path`]: choice.tone,
      ...(isFailedCheck ? { complication_active: true } : {}),
      ...(choice.risk === "high" && isFailedCheck ? { alarm_raised: true } : {}),
    },
    relationshipDeltas: charA
      ? [
          {
            characterId: charA.id,
            delta: isCriticalSuccess
              ? 2
              : isCriticalFailure
                ? -2
                : isFailedCheck
                  ? -1
                  : choiceVoiceId === v1
                    ? 1
                    : 0,
            note: isFailedCheck
              ? `Pushed back after your failed ${getVoiceMeta(voices, checkResult?.stat ?? choiceVoiceId).name}`
              : `Remembered your move on turn ${nextTurn}`,
          },
        ]
      : [],
    statDeltas,
  };

  const sceneTitle = isCriticalFailure
    ? "Salt in the Mechanism"
    : isCriticalSuccess
      ? "The Frequency Breaks Open"
      : isFailedCheck
        ? "A Slip on Wet Stone"
        : [
            "The Second Frequency",
            "Cold Brass & Wet Salt",
            "Margin Notes",
            "What the Tide Kept",
            "A Lantern Without Power",
          ][seed % 5];

  const narration = isCriticalFailure
    ? `Everything catches on the wrong edge at once. Your hand slips against the damp steel of ${locationObj?.name ?? "the room"}, knocking the relay dead and echoing a harsh metallic bark out across the harbor fog. Somewhere beneath the pier, an iron hatch answers back.`
    : isCriticalSuccess
      ? `For half a heartbeat, the noise inside ${locationObj?.name ?? "the room"} folds completely flat. You catch the exact seam beneath the oil-slick glass before anyone can hide it—fresh wax, coiled wire, and a name scratched right beneath tomorrow's date.`
      : isFailedCheck
        ? `It almost lands—then slides half an inch short. Inside ${locationObj?.name ?? "the room"}, the silence sharpens instead of softening. You don't get the clean confession you wanted, only the sudden certainty that whoever pulled the strings already expected you to push there.`
        : choice.risk === "high"
          ? `The door slams harder than you intended, throwing rust dust down across the damp glass. Out on the breakwater the dark water eats the sound whole—yet inside ${locationObj?.name ?? "the room"}, a relay snaps awake with the dull crack of a knuckle against teeth.`
          : choice.tone === "psyche" || choice.tone === "social"
            ? `A long wet silence settles between the map table and the window glass. Someone exhales once through the nose, not anger anymore—tiredness. Whatever secret kept ${locationObj?.name ?? "this room"} shuttered all winter is already slipping out through the cracks.`
            : `Beneath the oil-slick glass of ${locationObj?.name ?? "the chamber"}, tiny brass teeth tick backward against the storm wind. The frequency doesn't come from the lighthouse lamp—it climbs up out of the floorboards, wet and steady as an old heart.`;

  const dialogue = [
    {
      speakerId: primarySpeaker,
      expression: expressionA,
      text: isCriticalFailure
        ? "Brilliant. Every lookout on the breakwater just heard that. Move—unless you want to explain it in handcuffs."
        : isCriticalSuccess
          ? "How did you catch that? Nobody outside the harbor board even knew that cipher existed."
          : isFailedCheck
            ? "Careful where you lean, inspector. You're asking the right question with entirely the wrong leverage."
            : choice.risk === "high"
              ? "Kill the lamp. You didn't trip a warning bell—you just answered it."
              : choice.tone === "psyche" || choice.tone === "social"
                ? "Look closely at the ink. That wasn't written by a lighthouse keeper. It's your handwriting, three tides from now."
                : "Listen past the static. The carrier wave matches the old fog-bell under the stone pier.",
    },
    ...(secondarySpeaker && secondarySpeaker !== primarySpeaker
      ? [
          {
            speakerId: secondarySpeaker,
            expression: expressionB,
            text: grantsItem
              ? `Take the ${foundItem} before anyone sweeps the quay. Nobody leaves this archive empty-handed.`
              : isFailedCheck
                ? "Still salvageable. Find another angle before the shutters drop for good."
                : "Two minutes until the bell tolls again. Don't stand under the glass when it does.",
          },
        ]
      : []),
  ];

  const innerVoices: InnerVoiceLine[] = isFailedCheck
    ? [
        {
          stat: checkResult?.stat ?? v2,
          difficulty: checkResult?.difficultyLabel ?? "Medium",
          outcome: "Failure",
          text: isCriticalFailure
            ? "The worst kind of silence is the one right after you realize the lock clicked from the outside."
            : "Missed the beat by a breath. Failure isn't an ending—it's just a louder way of learning what the room is hiding.",
        },
        {
          stat: v0,
          difficulty: "Easy",
          outcome: "Success",
          text: "Look at how fast they covered the slip. You can retry a door once you know what key it wants.",
        },
      ]
    : isCriticalSuccess
      ? [
          {
            stat: checkResult?.stat ?? v0,
            difficulty: checkResult?.difficultyLabel ?? "Challenging",
            outcome: "Success",
            text: "Six and six. Pure signal through a gale of static. Every hidden seam in this place just lit up at once.",
          },
          {
            stat: v1,
            difficulty: "Easy",
            outcome: "Success",
            text: "Their breath caught before the answer left their teeth. You own the tempo of this room now.",
          },
        ]
      : choiceVoiceId === v1
        ? [
            {
              stat: v1,
              difficulty: "Medium",
              outcome: "Success",
              text: "Nobody lies this cleanly without rehearsing it in the dark. The tremor only came after you looked at the date.",
            },
            {
              stat: v3,
              difficulty: "Easy",
              outcome: "Success",
              text: "Keep your voice quiet. Quiet people own the room once everyone else starts explaining themselves.",
            },
          ]
        : [
            {
              stat: v0,
              difficulty: "Easy",
              outcome: "Success",
              text: "Three brass scratches around the dial screw. Someone tuned this frequency in a hurry—and left a fleck of red wax behind.",
            },
            {
              stat: v1,
              difficulty: "Trivial",
              outcome: "Success",
              text: "The glass feels slightly too warm for a dead tower. Something is still dreaming inside the wiring.",
            },
          ];

  const choiceCount = nextDepth % 3 === 1 ? 4 : nextDepth % 3 === 2 ? 2 : 3;
  const candidateChoices: Choice[] = [
    {
      id: `c-${nextTurn}-decode`,
      label: "Trace the red wax mark down to the floor conduit.",
      tone: v0,
      risk: enableSkillChecks ? "low" : undefined,
    },
    {
      id: `c-${nextTurn}-trust`,
      label: `Hold ${charA ? `${charA.name}'s` : "their"} gaze. \"Who else knew this bell still worked?\"`,
      tone: v1,
      risk: enableSkillChecks ? "medium" : undefined,
      check: enableSkillChecks
        ? {
            kind: "white",
            stat: v1,
            difficulty: DIFFICULTY_TARGET.Medium,
            difficultyLabel: "Medium",
          }
        : undefined,
    },
    {
      id: `c-${nextTurn}-force`,
      label: "Pull the breaker bar straight down and plunge the room into black.",
      tone: v2,
      risk: enableSkillChecks ? "high" : undefined,
      check: enableSkillChecks
        ? {
            kind: "red",
            stat: v2,
            difficulty: DIFFICULTY_TARGET.Hard,
            difficultyLabel: "Hard",
          }
        : undefined,
    },
    {
      id: `c-${nextTurn}-bluff`,
      label: "Key the mic once and send the wrong harbor code back out.",
      tone: v3,
      risk: enableSkillChecks ? "medium" : undefined,
      check: enableSkillChecks
        ? {
            kind: "white",
            stat: v3,
            difficulty: DIFFICULTY_TARGET.Easy,
            difficultyLabel: "Easy",
          }
        : undefined,
    },
  ];

  const choices = candidateChoices.slice(0, choiceCount);
  const memorySummary = isFailedCheck
    ? `Failed ${getVoiceMeta(voices, checkResult?.stat ?? choiceVoiceId).name} at ${locationObj?.name ?? locationId}; tension sharpened.`
    : `Moved to ${locationObj?.name ?? locationId}; ${grantsItem ? `took ${foundItem}` : "pressed the silence"}.`;

  const checkOutcome = checkResult
    ? { checkKey: makeCheckKey(parentNode.id, choice.id), result: checkResult }
    : undefined;
  const stateSnapshot = applyStatePatch(
    parentNode.stateSnapshot,
    statePatch,
    memorySummary,
    nextTurn,
    checkOutcome,
    voices
  );

  const node: StoryNode = {
    id: `node-${crypto.randomUUID().slice(0, 8)}`,
    parentNodeId: parentNode.id,
    fromChoiceId: choice.id,
    fromChoiceLabel: choice.label,
    depth: nextDepth,
    sceneTitle,
    locationId,
    mood,
    narration,
    dialogue,
    innerVoices,
    choices,
    checkResult,
    statePatch,
    stateSnapshot,
    memorySummary,
    createdAt: new Date().toISOString(),
    generatedBy: "mock/loom-demo-v1",
  };

  return { node, newCharacters, newLocations };
}
