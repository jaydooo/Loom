import crypto from "node:crypto";
import {
  DIFFICULTY_TARGET,
  buildFailedWhiteCheckRecord,
  getCheckKey,
  getEffectiveCheck,
  reflectionVoice,
} from "../game/checks";
import {
  DEFAULT_ITEM_CATALOG,
  buildDefaultLoadoutForPreset,
  buildDefaultProtagonist,
  inferItemMeta,
} from "../game/protagonist";
import {
  EQUIPMENT_SLOT_KEYS,
  resolveOpeningLoadout,
} from "../game/inventory";
import {
  DEFAULT_WORLD_TONE_DIALS,
  applyStatePatch,
  createInitialGameState,
  formatToneDialsDirective,
  relationshipToStartingScore,
  type ArtVibesInput,
  type BlueprintPromptInput,
  type CharacterPitchInput,
  type OpeningPromptInput,
  type SessionZeroChatInput,
  type WorldPitchInput,
} from "../game/state-engine";
import {
  VOICE_PALETTE,
  buildDemoVoicesForPreset,
  getVoiceMeta,
  inferVoiceForTone,
  normalizeStoryVoices,
  slugifyVoiceId,
} from "../game/voices";
import { resolveActiveWorld } from "../game/world-lineage";
import type {
  ArtVibeCandidate,
  BranchDiscoveries,
  CastMode,
  CharacterConceptOption,
  CharacterProfile,
  CheckRollResult,
  Choice,
  EquippedLoadout,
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
  WorldSeedOption,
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

const DEFAULT_DEMO_OIL_STYLE =
  "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, rich atmospheric lighting, painterly character portraits";

const MOCK_WORLD_POOL: WorldSeedOption[] = [
  {
    id: "salt-glass-signal",
    title: "The Salt-Glass Signal",
    genre: "Coastal Literary Noir",
    pitch:
      "A dead lighthouse begins broadcasting tomorrow night's casualty ledger over rain-soaked shortwave. The harbor archivist recognizes the reader's voice—and won't lift her thumb off tonight's page.",
    openingHook:
      "Rain hammers slate shingles as your cracked brass receiver clears into a calm voice reciting tomorrow's harbor dead.",
    locationName: "Tide-Locked Harbor Archive",
    locationDescription: "Salt-timber chart room overlooking a fog-drowned breakwater and the dark beacon.",
    locationVisualPrompt: "Dusk fog-choked coastal harbor archive with amber desk lamp and distant lighthouse beam, impasto oil painting",
    moodColor: "#d9a952",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "slow-burn", darkness: "gritty-noir", proseStyle: "literary-disco", openingStyle: "in-media-res" },
  },
  {
    id: "cinder-court",
    title: "Cinder Court",
    genre: "Clockwork Intrigue",
    pitch:
      "During an eclipse vote, the Automaton Chancellor freezes mid-ballot clutching a wax-sealed decree bearing your crest. Half the gilded council smells treason while furnace steam climbs beneath the floor.",
    openingHook:
      "Gears click once every three seconds in the vaulted hall while twenty magistrates stare at the wax crest in your pocket.",
    locationName: "The Eclipse Gallery",
    locationDescription: "Vaulted marble hall lit by suspended copper lanterns and silent brass ballot urns.",
    locationVisualPrompt: "Grand vaulted clockwork palace gallery during an eclipse, impasto oil painting",
    moodColor: "#c95d43",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "balanced", darkness: "gritty-noir", proseStyle: "literary-disco", openingStyle: "interrogation" },
  },
  {
    id: "orbital-drift-09",
    title: "Orbital Drift 09",
    genre: "Deep-Space Dread",
    pitch:
      "You thaw forty hours past Jupiter with a reactor humming in a ragged double-tap. The salvage AI insists only one pod opened—yet a warm palm print blooms inside the observatory glass.",
    openingHook:
      "Emergency scrubbers click awake inside cryo-fog as a damp handprint fogs the amber viewport from the wrong side.",
    locationName: "Observatory Ring B",
    locationDescription: "Curved viewport framing Jupiter's amber rim, streaked with unexplained condensation.",
    locationVisualPrompt: "Dark orbital observatory ring with amber storm glow outside rain-streaked glass, impasto oil painting",
    moodColor: "#5cb6d4",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "tight-thriller", darkness: "bleak", proseStyle: "cinematic", openingStyle: "waking-lost" },
  },
  {
    id: "red-alkali-telegraph",
    title: "Red Alkali Telegraph",
    genre: "Weird Western",
    pitch:
      "A desert rail town wakes to find every telegraph wire humming with a dead marshal's confession. The silver mine has stopped paying wages, and the water tower just ticked backward by two degrees.",
    openingHook:
      "Alkali dust settles across the saloon poker table while the corner sounder clatters out the exact time you killed nobody—yet.",
    locationName: "Drywell Dispatch Office",
    locationDescription: "Sun-bleached pine shack buzzing with hot brass keys and red glass insulators.",
    locationVisualPrompt: "Dusk weird western telegraph office glowing amber against ochre desert mesas, impasto oil painting",
    moodColor: "#d98c54",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "balanced", darkness: "gritty-noir", proseStyle: "spare-pulp", openingStyle: "quiet-arrival" },
  },
  {
    id: "drowned-bell-choir",
    title: "The Drowned Bell Choir",
    genre: "Sunken Heist Gothic",
    pitch:
      "Three neighborhoods of a canal metropolis sink one inch every winter, leaving submerged vaults full of gilded confessions. Tonight a debt-broker hires you to rob a cathedral whose bells only ring underwater.",
    openingHook:
      "Canal oil shimmers orange beneath the gondola lantern as your crowbar finds the flooded crypt's warm brass seal.",
    locationName: "Submerged Nave Landing",
    locationDescription: "Black canal stairs leading beneath candlelit vaults steeped in wet incense.",
    locationVisualPrompt: "Sunken gothic cathedral canal stairs reflecting amber lanterns in dark water, impasto oil painting",
    moodColor: "#73a89e",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "balanced", darkness: "gritty-noir", proseStyle: "poetic", openingStyle: "in-media-res" },
  },
  {
    id: "mycelium-border",
    title: "Pale Spore Customs",
    genre: "Fungal Borderland Gothic",
    pitch:
      "Along a quarantine ridge, luminous white moss grows inside anyone who tells a deliberate lie. The checkpoint magistrate just summoned you inside—wearing a scarf knotted tight around his throat.",
    openingHook:
      "Amber gas lamps hiss across the customs gate while pale spores drift softly across your stamped travel papers.",
    locationName: "Gate Four Quarantine Desk",
    locationDescription: "Damp timber booth lined with glass specimen jars and sweating iron stoves.",
    locationVisualPrompt: "Foggy fungal borderland customs checkpoint glowing amber and pale sage, impasto oil painting",
    moodColor: "#7f9468",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "slow-burn", darkness: "bleak", proseStyle: "literary-disco", openingStyle: "interrogation" },
  },
  {
    id: "diplomat-in-rain",
    title: "Rain Over Embassy Row",
    genre: "1970s Cold Espionage",
    pitch:
      "A defector leaves half a microfilm key inside a wet coat pocket at a jazz bar three blocks from the border wall. Every agency in town wants the key—and none of them admit the man existed.",
    openingHook:
      "Wet wool steams against a neon radiator as a scratched trumpet record skips over a whispered dead-drop address.",
    locationName: "The Velvet Consulate Bar",
    locationDescription: "Smoke-hazed basement lounge lined with amber booths and frosted cellar windows.",
    locationVisualPrompt: "1970s rain-soaked European espionage bar with amber lamps and wet street shadows, impasto oil painting",
    moodColor: "#a578d6",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "slow-burn", darkness: "grounded", proseStyle: "spare-pulp", openingStyle: "quiet-arrival" },
  },
  {
    id: "neon-pawnshop",
    title: "Neon & Second Mortgages",
    genre: "Humid Crime Pulp",
    pitch:
      "In a heatwave city where memories can be pawned for rent, someone just redeemed a murder weapon under your mother's maiden name. The pawnshop shutter drops before the AC stops rattling.",
    openingHook:
      "Pink tube-light buzzes over cracked velvet trays while the clerk slides a warm brass revolver across your eviction notice.",
    locationName: "Kowloon-Style Midnight Pawn",
    locationDescription: "Narrow steel-grated storefront thick with soldering smoke and sweating glass.",
    locationVisualPrompt: "Humid night neon pawnshop interior bathed in bruised crimson and ochre light, impasto oil painting",
    moodColor: "#d47aa6",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "tight-thriller", darkness: "mature-unfiltered", proseStyle: "spare-pulp", openingStyle: "in-media-res" },
  },
  {
    id: "white-floe-station",
    title: "Station 14, White Floe",
    genre: "Polar Station Mystery",
    pitch:
      "Midwinter darkness strands a whaling and weather outpost for six weeks with no air lift. The chef insists a sixth plate went missing from the galley—when the roster only lists five souls.",
    openingHook:
      "Frost creeps past the diesel door seal while someone scrapes slow deliberate Morse into the exterior hull above your bunk.",
    locationName: "Mess Hall of Station 14",
    locationDescription: "Yellow-lit corrugated steel galley humming over forty feet of black pack ice.",
    locationVisualPrompt: "Isolated Arctic polar station galley at polar night, warm yellow window against indigo ice, impasto oil painting",
    moodColor: "#5cb6d4",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "slow-burn", darkness: "bleak", proseStyle: "cinematic", openingStyle: "waking-lost" },
  },
  {
    id: "gilded-alembic",
    title: "The Gilded Alembic",
    genre: "Decadent Occult Academy",
    pitch:
      "Behind limestone walls, tenured alchemists duel with bottled weather and buried scandals for a dying patron's estate. Your mentor vanishes leaving one glass vial labeled with tomorrow's apology.",
    openingHook:
      "Candles bend sideways without wind inside the dissection library as blue glass dust settles across the attendance book.",
    locationName: "West Conservatory Library",
    locationDescription: "Tall brass-railed shelves packed with soot-stained folios and simmering copper flasks.",
    locationVisualPrompt: "Decadent candlelit occult academy library with brass alembics and crimson velvet, impasto oil painting",
    moodColor: "#a578d6",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "balanced", darkness: "mature-unfiltered", proseStyle: "poetic", openingStyle: "quiet-arrival" },
  },
  {
    id: "sun-bleached-duneship",
    title: "Salt Wreck of the Ozyman",
    genre: "Desert Salvage Thriller",
    pitch:
      "A buried freighter emerges from a dry salt basin after a freak sandstorm, its cargo hold still humming cold. Rival scavenger crews race toward nightfall—when the metal cools and starts remembering voices.",
    openingHook:
      "Sand pours steadily through the cracked bulkhead while your headlamp picks out fresh bootprints walking deeper inside.",
    locationName: "Exposed Cargo Rib Nine",
    locationDescription: "Rusted iron hull ribs arcing over bright salt crust beneath a bruised twilight sky.",
    locationVisualPrompt: "Massive rusted derelict freighter half-buried in desert salt flats at twilight, impasto oil painting",
    moodColor: "#e0864b",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "tight-thriller", darkness: "gritty-noir", proseStyle: "cinematic", openingStyle: "in-media-res" },
  },
  {
    id: "last-express-sleeper",
    title: "Carriage Nine After Midnight",
    genre: "Surreal Night Train",
    pitch:
      "The sleeper express stopped calling out station names three borders ago, yet the dining car keeps serving hot espresso and crisp newspapers from cities that burned down. One passenger is holding your luggage claim check.",
    openingHook:
      "Mahogany panels rattle over black pine country as the conductor punches your ticket twice and whispers not to wake Carriage Eight.",
    locationName: "Dining Car of the Night Express",
    locationDescription: "Green-shaded brass table lamps swaying over white linen and streaked rain glass.",
    locationVisualPrompt: "Vintage luxury night train dining car glowing warm amber against dark pine forest storm, impasto oil painting",
    moodColor: "#d9a952",
    artStyle: DEFAULT_DEMO_OIL_STYLE,
    toneDials: { pacing: "balanced", darkness: "gritty-noir", proseStyle: "poetic", openingStyle: "waking-lost" },
  },
];

interface CharacterTemplate {
  name: string;
  archetype: string;
  flaw: string;
  appearance: string;
  visualPrompt: string;
  conditionNote: string;
  goalOrSecret: string;
  startingEquipped: Partial<EquippedLoadout>;
  voices: StoryVoice[];
}

const MOCK_CHARACTER_POOL: CharacterTemplate[] = [
  {
    name: "Rowan Mercer",
    archetype: "Disgraced Auditor",
    flaw: "Can't Walk Away",
    appearance: "Lean frame, damp dark hair, tired watchful eyes, ink-stained cuffs.",
    visualPrompt: "Full-body impasto oil portrait of a gaunt literary noir auditor in heavy dark trench coat",
    conditionNote: "Sleepless, pulse calm beneath cold rain.",
    goalOrSecret: "Your own signature approved the ledger you're trying to expose tonight.",
    startingEquipped: {
      head: "Oilskin Harbor Cap",
      outerwear: "Charcoal Waxed Trench Coat",
      outfit: "Salt-Knit Wool Sweater",
      accessory: "Tarnished Brass Whistle",
      leftHand: "Waterlogged Field Ledger",
      rightHand: "Cracked Brass Receiver",
    },
    voices: [
      { id: "sharp-ledger", name: "Sharp Ledger", persona: "Reads missing sums, false seals, and timing gaps down to the half-second.", color: "#5cb6d4", startingLevel: 5 },
      { id: "salt-memory", name: "Salt Memory", persona: "Catches ghosts inside quiet rooms and debts you hoped were buried.", color: "#a578d6", startingLevel: 5 },
      { id: "iron-nerve", name: "Iron Nerve", persona: "Holds your breathing flat while a liar stares you down.", color: "#d05147", startingLevel: 4 },
      { id: "dock-clout", name: "Dock Clout", persona: "Knows which stamped paper opens a locked gate without a fight.", color: "#d9a952", startingLevel: 4 },
    ],
  },
  {
    name: "Elenor Rook",
    archetype: "Velvet Fixer",
    flaw: "Hiding a Secret",
    appearance: "Cropped silver-streaked hair, sharp collar, effortless posture with a burn scar on one knuckle.",
    visualPrompt: "Full-body impasto oil portrait of a sharp-eyed envoy fixer in dark burgundy wool cape",
    conditionNote: "Poised, scent of lamp oil and clove smoke.",
    goalOrSecret: "You traded a witness's real name to buy your sibling one safe crossing.",
    startingEquipped: {
      head: "",
      outerwear: "Burgundy Envoy Greatcoat",
      outfit: "Tailored Charcoal Suit",
      accessory: "Forged Signet Ring",
      leftHand: "Silk Cipher Handkerchief",
      rightHand: "Slim Brass Lighter",
    },
    voices: [
      { id: "velvet-tongue", name: "Velvet Tongue", persona: "Turns courtesy and flattery into razor wire without raising your pitch.", color: "#a578d6", startingLevel: 6 },
      { id: "court-poise", name: "Court Poise", persona: "Counts who bows first, who glances at exits, and who commands the table.", color: "#d9a952", startingLevel: 5 },
      { id: "cold-exit", name: "Cold Exit", persona: "Maps every latch, stairwell, and bribeable clerk in under three seconds.", color: "#5cb6d4", startingLevel: 4 },
      { id: "gallows-wit", name: "Gallows Wit", persona: "Cracks dry jokes right when the velvet gloves come off.", color: "#7f9468", startingLevel: 4 },
    ],
  },
  {
    name: "Gideon Hale",
    archetype: "Burnt-Out Enforcer",
    flaw: "Blood Debt",
    appearance: "Broad weathered shoulders, bruised knuckles, grey stubble, coat hanging heavy over old scars.",
    visualPrompt: "Full-body impasto oil portrait of a tired heavy-set enforcer in frayed olive utility coat",
    conditionNote: "Stiff shoulder, adrenaline lingering like coffee.",
    goalOrSecret: "You promised the dead man's sister you'd leave this life before Friday.",
    startingEquipped: {
      head: "Scuffed Flat Cap",
      outerwear: "Frayed Olive Field Coat",
      outfit: "Worn Canvas Harness & Boots",
      accessory: "Cracked Silver Dog-Tag",
      leftHand: "Heavy Iron Torch",
      rightHand: "Wrapped Brass Knuckles",
    },
    voices: [
      { id: "half-light", name: "Half-Light", persona: "Flashes animal paranoia before a bottle breaks or a door kicks open.", color: "#d05147", startingLevel: 6 },
      { id: "gravel-nerve", name: "Gravel Nerve", persona: "Ignores cold, pain, and bluster so you stay upright last.", color: "#e0864b", startingLevel: 5 },
      { id: "street-sense", name: "Street Sense", persona: "Knows the difference between desperate talk and real muscle.", color: "#d9a952", startingLevel: 4 },
      { id: "mercy-ache", name: "Mercy Ache", persona: "Notices who is shivering in the corner and hates when you walk past.", color: "#7f9468", startingLevel: 4 },
    ],
  },
  {
    name: "Nadia Voss",
    archetype: "Archivist of Ghosts",
    flaw: "Haunted Past",
    appearance: "Dark observant eyes, coiled ochre scarf, graphite smudges across quick careful fingers.",
    visualPrompt: "Full-body impasto oil portrait of a sharp telegraph archivist in waxed navy coat and ochre scarf",
    conditionNote: "Cold fingertips, ears tuned to every hum in the walls.",
    goalOrSecret: "You kept the only intact cipher copy after everyone swore it burned.",
    startingEquipped: {
      head: "",
      outerwear: "Waxed Indigo Archivist Coat",
      outfit: "Ribbed Slate Turtleneck",
      accessory: "Frayed Ochre Signal Scarf",
      leftHand: "Annotated Cipher Notebook",
      rightHand: "Copper Signal Loupe",
    },
    voices: [
      { id: "pale-archive", name: "Pale Archive", persona: "Pulls forgotten names, dates, and drowned voices straight from the air.", color: "#a578d6", startingLevel: 6 },
      { id: "forensic-eye", name: "Forensic Eye", persona: "Spots fresh ink, bent hinges, and rewritten pages at ten paces.", color: "#5cb6d4", startingLevel: 5 },
      { id: "quiet-dread", name: "Quiet Dread", persona: "Warns you softly when the shadows bend the wrong way.", color: "#d05147", startingLevel: 4 },
      { id: "dry-mercy", name: "Dry Mercy", persona: "Keeps a small fire burning for lost souls who lied to survive.", color: "#7f9468", startingLevel: 4 },
    ],
  },
  {
    name: "Sora Kell",
    archetype: "Contraband Broker",
    flaw: "Self-Destructive",
    appearance: "Agile lean build, wry half-smile, patched slate vest lined with hidden brass buttons.",
    visualPrompt: "Full-body impasto oil portrait of a wry young salvage broker in patched amber-slate vest",
    conditionNote: "Wired on chicory tea, grinning into trouble.",
    goalOrSecret: "You owe three factions the exact same stolen crate tonight.",
    startingEquipped: {
      head: "Folded Leather Goggles",
      outerwear: "Patched Canvas Duster",
      outfit: "Oil-Stained Utility Jumper",
      accessory: "Luck Charm Keyring",
      leftHand: "Forged Transit Pass",
      rightHand: "Compact Flare Pistol",
    },
    voices: [
      { id: "quick-hands", name: "Quick Hands", persona: "Palms seals, reads locks, and improvises escapes before the breath lands.", color: "#e0864b", startingLevel: 6 },
      { id: "street-hustle", name: "Street Hustle", persona: "Prices every promise, rumor, and favor in cold leverage.", color: "#d9a952", startingLevel: 5 },
      { id: "lucky-streak", name: "Lucky Streak", persona: "Dares you to flip the table on terrible odds just to watch it spin.", color: "#73a89e", startingLevel: 4 },
      { id: "thin-ice", name: "Thin Ice", persona: "Counts the seconds before your latest lie cracks straight through.", color: "#d05147", startingLevel: 4 },
    ],
  },
  {
    name: "Dr. Aris Thorne",
    archetype: "Disillusioned Scholar",
    flaw: "Paranoid",
    appearance: "Hollow-eyed composure, wire-rimmed spectacles, soot and iodine stains across pale hands.",
    visualPrompt: "Full-body impasto oil portrait of a weary scholar physician in slate wool overcoat with spectacles",
    conditionNote: "Steady hands, ringing migraine behind the eyes.",
    goalOrSecret: "You erased twelve minutes from the only witness report that mattered.",
    startingEquipped: {
      head: "Wire-Rimmed Spectacles",
      outerwear: "Slate Wool Overcoat",
      outfit: "High-Collar Linen Shirt",
      accessory: "Silver Pocket Chronometer",
      leftHand: "Leather Satchel of Vials",
      rightHand: "Brass Surgical Tweezers",
    },
    voices: [
      { id: "cold-anatomy", name: "Cold Anatomy", persona: "Dissects pulse, tremor, sweat, and motive like specimens on glass.", color: "#5cb6d4", startingLevel: 6 },
      { id: "fever-theory", name: "Fever Theory", persona: "Connects impossible clues into terrifyingly plausible hypotheses.", color: "#a578d6", startingLevel: 5 },
      { id: "old-regret", name: "Old Regret", persona: "Remembers every door you closed while pretending it was mercy.", color: "#73a89e", startingLevel: 4 },
      { id: "brittle-spine", name: "Brittle Spine", persona: "Demands dignity even when your hands tremble.", color: "#d05147", startingLevel: 4 },
    ],
  },
  {
    name: "Maren Vance",
    archetype: "Debt-Bound Courier",
    flaw: "Can't Trust Anyone",
    appearance: "Compact watchful stance, wet leather collar, dark braid tucked against biting wind.",
    visualPrompt: "Full-body impasto oil portrait of a resolute night courier in dark leather coat with satchel",
    conditionNote: "Wind-chapped cheeks, boots soaked through.",
    goalOrSecret: "You peeked inside tonight's sealed parcel before leaving the pier.",
    startingEquipped: {
      head: "Worn Wool Watchcap",
      outerwear: "Cropped Leather Courier Coat",
      outfit: "Dark Utility Trousers & Boots",
      accessory: "Braided Wax Cord",
      leftHand: "Locked Oilskin Satchel",
      rightHand: "Storm Lantern",
    },
    voices: [
      { id: "route-sense", name: "Route Sense", persona: "Remembers alleys, tide clocks, and shadows nobody else bothers to map.", color: "#7f9468", startingLevel: 5 },
      { id: "sharp-ear", name: "Sharp Ear", persona: "Picks up whispered names and boot scrapes through thick walls.", color: "#5cb6d4", startingLevel: 5 },
      { id: "red-alarm", name: "Red Alarm", persona: "Screams the moment hospitality starts smelling like a trap.", color: "#d05147", startingLevel: 5 },
      { id: "quiet-spite", name: "Quiet Spite", persona: "Keeps score against every rich voice who treated you like furniture.", color: "#d9a952", startingLevel: 4 },
    ],
  },
  {
    name: "Julian Vane",
    archetype: "Fallen Aristocrat",
    flaw: "Self-Destructive",
    appearance: "Faded elegance, velvet lapels dusted with ash, exhausted charm across a razor jaw.",
    visualPrompt: "Full-body impasto oil portrait of a ruined aristocrat in ash-dusted dark velvet overcoat",
    conditionNote: "Slightly hungover, spine impossibly straight.",
    goalOrSecret: "You pawned the family heirloom to pay off someone else's blackmail.",
    startingEquipped: {
      head: "",
      outerwear: "Ash-Dusted Velvet Overcoat",
      outfit: "Worn Ivory Waistcoat",
      accessory: "Cracked Pearl Cufflinks",
      leftHand: "Silver Flask",
      rightHand: "Ivory-Handled Cane",
    },
    voices: [
      { id: "velvet-ruin", name: "Velvet Ruin", persona: "Pours bitter grace and devastating wit into every dying room.", color: "#d47aa6", startingLevel: 6 },
      { id: "bloodline", name: "Bloodline", persona: "Reads old crests, table manners, and inherited cruelties at a glance.", color: "#d9a952", startingLevel: 5 },
      { id: "hollow-ache", name: "Hollow Ache", persona: "Turns heartbreak and nostalgia into unsettling clarity.", color: "#a578d6", startingLevel: 4 },
      { id: "reckless-grace", name: "Reckless Grace", persona: "Steps directly onto thin ice just to prove you don't flinch.", color: "#e0864b", startingLevel: 4 },
    ],
  },
];

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const MOCK_ART_VIBE_POOL: ArtVibeCandidate[] = [
  {
    id: "impasto-noir-oil",
    name: "Impasto Noir Oil",
    tagline: "Thick palette-knife brushwork steeped in ochre streetlight and bruised umber shadow.",
    artStyle: "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, warm amber lamplight cutting through deep umber and slate shadows, literary noir atmosphere",
    palette: ["#1b1612", "#6e513a", "#d9a952", "#8e3226"],
    demoArtKey: "harbor",
  },
  {
    id: "ink-wash-gouache",
    name: "Ink Wash & Gouache",
    tagline: "Bleed-edge sumi ink linework floated over muted matte gouache and damp paper grain.",
    artStyle: "Hand-painted sumi ink wash and matte gouache on textured cold-press cotton paper, expressive dry-brush contours, desaturated indigo, fog grey, and pale rust highlights",
    palette: ["#1e242b", "#596a78", "#c2bcb0", "#b35842"],
    demoArtKey: "causeway",
  },
  {
    id: "celluloid-35mm",
    name: "35mm Rain-Grain Film",
    tagline: "Tungsten-lit analog cinema stills with wet halation, deep blacks, and moody lens fog.",
    artStyle: "Moody 1970s 35mm analog cinema still, subtle film grain, tungsten amber practical lighting against teal night shadows, wet reflections, atmospheric depth of field",
    palette: ["#10181c", "#325861", "#d49851", "#6c362e"],
    demoArtKey: "lantern",
  },
  {
    id: "gilded-woodcut",
    name: "Woodcut & Tarnished Gold",
    tagline: "Carved relief shadows pressed onto soot parchment and veined with oxidized brass leaf.",
    artStyle: "Dramatic gothic woodcut engraving enhanced with tarnished gold leaf accents, bold cross-hatching, aged soot-and-parchment palette, stark chiaroscuro silhouettes",
    palette: ["#14110f", "#4b3e2e", "#bfa15f", "#7e2d25"],
    demoArtKey: "title",
  },
  {
    id: "ligne-claire-dusk",
    name: "Ligne Claire Dusk",
    tagline: "Crisp architectural European ink contours flooded with hazy pastel dusk watercolors.",
    artStyle: "European ligne claire graphic novel illustration with fine clean black ink linework and lush atmospheric dusk watercolor washes, muted teal, coral, and faded ochre",
    palette: ["#1f2a33", "#4f8490", "#d98c66", "#e0cfab"],
    demoArtKey: "harbor",
  },
  {
    id: "dark-cel-anime",
    name: "90s Dark Cel Anime",
    tagline: "Hand-painted background matte art paired with razor cel shadows and neon-bruised dusk.",
    artStyle: "1990s hand-painted theatrical dark anime background art, crisp dramatic cel-shaded contrast, deep twilight violet and sodium-vapor amber lighting, atmospheric haze",
    palette: ["#171321", "#5a4978", "#d9924c", "#c9515a"],
    demoArtKey: "lantern",
  },
  {
    id: "charcoal-terracotta",
    name: "Charcoal & Terracotta",
    tagline: "Restless rubbed vine charcoal studies punctuated by raw sienna and vermilion smudges.",
    artStyle: "Raw expressive vine charcoal and chalk drawing on warm dark-toned paper, dramatic smudged chiaroscuro shadows accented only by burnt terracotta and pale bone highlights",
    palette: ["#161311", "#473e38", "#c95d43", "#dfd5c3"],
    demoArtKey: "causeway",
  },
  {
    id: "candlelit-flemish",
    name: "Candlelit Flemish Oil",
    tagline: "Velvet black glazes, silver specular edges, and solemn baroque candle illumination.",
    artStyle: "Baroque Flemish chiaroscuro oil painting with layered dark translucent glazes, dramatic single-candle lighting, warm antique brass reflections, fine classical brushwork",
    palette: ["#0f0d0b", "#403122", "#c8a165", "#7a3026"],
    demoArtKey: "title",
  },
];

export interface MockArtVibesResult {
  gmReply: string;
  candidates: ArtVibeCandidate[];
}

export function buildMockArtVibes(input: ArtVibesInput): MockArtVibesResult {
  const demoKeys = ["harbor", "lantern", "causeway", "title"];
  if (input.likedCandidate) {
    const liked = input.likedCandidate;
    const variations: ArtVibeCandidate[] = [
      {
        id: `${slugifyVoiceId(liked.name)}-warmer`,
        name: `${liked.name} · Amber`,
        tagline: `Warmer candlelit take on ${liked.name.toLowerCase()} with richer ochre glow and deeper shadows.`,
        artStyle: `${liked.artStyle}, pushed toward warmer amber tungsten highlights and deep burnt-umber shadow edges`,
        palette: [liked.palette[0] ?? "#171310", "#6f4a2e", "#e0ab52", "#9e3a28"],
        demoArtKey: "lantern",
      },
      {
        id: `${slugifyVoiceId(liked.name)}-colder`,
        name: `${liked.name} · Storm`,
        tagline: `Bleaker rain-washed interpretation with cold slate fog and razor steel highlights.`,
        artStyle: `${liked.artStyle}, cooled toward fog-drenched slate blue, storm grey, and sparse silver rim light`,
        palette: ["#12181e", "#385061", "#9bb0ba", "#6e4038"],
        demoArtKey: "causeway",
      },
      {
        id: `${slugifyVoiceId(liked.name)}-raw`,
        name: `${liked.name} · Raw`,
        tagline: `Rougher, more tactile and expressive grain with bolder contrast and stark composition.`,
        artStyle: `${liked.artStyle}, heightened raw hand-made texture, bolder high-contrast silhouettes, and rawer analog grain`,
        palette: ["#110e0c", "#4c4036", "#d08d4f", "#a63a30"],
        demoArtKey: "harbor",
      },
    ];
    return {
      gmReply: `Dialed in three closer riffs on "${liked.name}"—warmer amber, colder storm-washed, and rawer high-contrast grain. Paint and pick the exact mood you want to lock.`,
      candidates: variations,
    };
  }

  const note = input.userNote?.trim() ?? "";
  const lower = note.toLowerCase();
  const ordered = shuffleArray(MOCK_ART_VIBE_POOL);
  let picked = ordered;
  if (note) {
    picked = [...MOCK_ART_VIBE_POOL].sort((a, b) => {
      const aHay = `${a.name} ${a.tagline} ${a.artStyle}`.toLowerCase();
      const bHay = `${b.name} ${b.tagline} ${b.artStyle}`.toLowerCase();
      const score = (hay: string) =>
        lower
          .split(/\s+/)
          .filter((w) => w.length > 2)
          .reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
      return score(bHay) - score(aHay);
    });
  }

  const finalThree: ArtVibeCandidate[] = picked.slice(0, 3).map((v, idx) => ({
    ...v,
    id: `${v.id}-${Math.floor(Math.random() * 900 + 100)}`,
    artStyle: note ? `${note}. ${v.artStyle}` : v.artStyle,
    demoArtKey: demoKeys[idx % demoKeys.length],
  }));

  return {
    gmReply: note
      ? `Prepared three visual interpretations echoing "${note.slice(0, 60)}${note.length > 60 ? "…" : ""}". Compare the three plates side-by-side, push "More Like This" on a favorite, or lock one straight into Turn 1.`
      : `Laid out three contrasting visual mediums for "${input.title || "your story"}". Pick the one whose lighting and texture hits right—or hit "More Like This" to narrow it down.`,
    candidates: finalThree,
  };
}

export interface MockWorldPitchResult {
  gmReply: string;
  quickReplies: string[];
  selectedSeedId: string | null;
  seeds: WorldSeedOption[];
}

export function buildMockWorldPitch(input: WorldPitchInput): MockWorldPitchResult {
  const rawPrompt = input.prompt.trim();
  const lower = rawPrompt.toLowerCase();
  const isSurprise = input.surpriseMe || !rawPrompt;
  const wantsFreshFive =
    isSurprise ||
    !input.currentSeeds ||
    input.currentSeeds.length === 0 ||
    /(five new|5 new|different|start over|fresh|reroll|other options|none of these)/.test(
      lower
    );

  // Elaborate on the currently selected seed when user sends a follow-up note
  if (
    !wantsFreshFive &&
    input.currentSeeds &&
    input.currentSeeds.length === 5 &&
    input.selectedSeedId
  ) {
    const target = input.currentSeeds.find((s) => s.id === input.selectedSeedId);
    if (target) {
      const updated: WorldSeedOption = {
        ...target,
        pitch: `${target.pitch.split(".")[0]}. ${rawPrompt.slice(0, 140)}${rawPrompt.endsWith(".") ? "" : "."}`,
        openingHook: `${target.openingHook} (${rawPrompt.slice(0, 90)})`,
        toneDials: {
          ...target.toneDials,
          ...(/(bleak|dark|grim|brutal)/.test(lower)
            ? { darkness: "bleak" as const }
            : /(unfiltered|mature|nsfw|adult)/.test(lower)
              ? { darkness: "mature-unfiltered" as const }
              : {}),
          ...(/(fast|tight|thriller|urgent)/.test(lower)
            ? { pacing: "tight-thriller" as const }
            : /(slow|burn|atmospheric)/.test(lower)
              ? { pacing: "slow-burn" as const }
              : {}),
        },
        directorNotes: `${target.directorNotes ? `${target.directorNotes} ` : ""}${rawPrompt.slice(0, 160)}`.trim(),
      };
      return {
        gmReply: `Good instinct—I folded that straight into "${updated.title}" while keeping the other four seeds untouched. Ready to step into who you want to be in this world, or push the setting even sharper?`,
        quickReplies: [
          "Make the opening scene even bleaker",
          "Give me 5 totally fresh worlds instead",
          "That's the one — tighten the hook with a twist",
        ],
        selectedSeedId: updated.id,
        seeds: input.currentSeeds.map((s) => (s.id === updated.id ? updated : s)),
      };
    }
  }

  const picked = shuffleArray(MOCK_WORLD_POOL).slice(0, 5);
  if (!isSurprise && rawPrompt) {
    const shortSpark = rawPrompt.slice(0, 70);
    const customized: WorldSeedOption[] = picked.map((seed, idx) => {
      const angles = [
        `Viewed through a sharp conspiracy lens: ${shortSpark}`,
        `Intimate, claustrophobic, and deeply personal: ${shortSpark}`,
        `High-stakes race before midnight strikes: ${shortSpark}`,
        `Haunted by old debts and moral rot: ${shortSpark}`,
        `Surreal, wry, and quietly devastating: ${shortSpark}`,
      ];
      return {
        ...seed,
        id: `${seed.id}-${idx + 1}`,
        pitch: `${angles[idx]}. ${seed.pitch.split(".").slice(1).join(".").trim() || seed.pitch}`,
        directorNotes: `Anchor the story around: ${rawPrompt.slice(0, 180)}`,
      };
    });

    return {
      gmReply: `Love that spark. I spun "${rawPrompt.slice(0, 64)}${rawPrompt.length > 64 ? "…" : ""}" into five distinct worlds below—each with a different mood, pace, and opening crack in the armor. Click one to lock or elaborate on it, or ask for five totally fresh angles.`,
      quickReplies: [
        "Make the selected world darker & tighter",
        "Add a supernatural or eerie undercurrent",
        "Give me 5 completely different worlds",
      ],
      selectedSeedId: customized[0]?.id ?? null,
      seeds: customized,
    };
  }

  return {
    gmReply: `Full creative freedom—I laid five wildly different worlds on the table, from wet harbors to night trains and buried hulls. Pick the one that pulls at you and bend it however you like, or tell me to roll five fresh ones.`,
    quickReplies: [
      "Give me 5 completely different worlds",
      "Make the selected world bleaker & grittier",
      "Keep the setting grounded with dry gallows humor",
    ],
    selectedSeedId: null,
    seeds: picked,
  };
}

export interface MockCharacterPitchResult {
  gmReply: string;
  quickReplies: string[];
  selectedCharacterId: string | null;
  characters: CharacterConceptOption[];
}

export function buildMockCharacterPitch(
  input: CharacterPitchInput
): MockCharacterPitchResult {
  const rawPrompt = input.prompt.trim();
  const lower = rawPrompt.toLowerCase();
  const w = input.selectedWorld;
  const isSurprise = input.surpriseMe || !rawPrompt;
  const wantsFreshFive =
    isSurprise ||
    !input.currentCharacters ||
    input.currentCharacters.length === 0 ||
    /(five new|5 new|different|start over|fresh|reroll|other options|new cast)/.test(
      lower
    );

  if (
    !wantsFreshFive &&
    input.currentCharacters &&
    input.currentCharacters.length === 5 &&
    input.selectedCharacterId
  ) {
    const target = input.currentCharacters.find(
      (c) => c.id === input.selectedCharacterId
    );
    if (target) {
      const updated: CharacterConceptOption = {
        ...target,
        goalOrSecret: `${target.goalOrSecret.split(".")[0]}. ${rawPrompt.slice(0, 140)}`,
        conditionNote: `Shaped by: ${rawPrompt.slice(0, 90)}`,
        ...(/(flaw|debt|secret|haunt|paranoid)/.test(lower)
          ? { flaw: /(debt)/.test(lower) ? "Blood Debt" : /(paranoid)/.test(lower) ? "Paranoid" : "Haunted Past" }
          : {}),
        ...(/(coat|dark|black|leather|scar)/.test(lower)
          ? {
              appearance: `${target.appearance} ${rawPrompt.slice(0, 80)}`.trim(),
            }
          : {}),
      };
      return {
        gmReply: `Refined ${updated.name} (${updated.archetype}) in place—their secret, bearing, and flaw now echo your note. Ready to step into the pre-filled CRPG Folio to fine-tune gear and stat pips?`,
        quickReplies: [
          "Give them a sharper, more dangerous secret",
          "Roll 5 fresh protagonist concepts instead",
          "Make their flaw hit harder in Turn 1",
        ],
        selectedCharacterId: updated.id,
        characters: input.currentCharacters.map((c) =>
          c.id === updated.id ? updated : c
        ),
      };
    }
  }

  const picked = shuffleArray(MOCK_CHARACTER_POOL).slice(0, 5);
  const characters: CharacterConceptOption[] = picked.map((tpl, idx) => ({
    id: `${slugifyVoiceId(tpl.name)}-${idx + 1}`,
    name: tpl.name,
    archetype: tpl.archetype,
    flaw: tpl.flaw,
    appearance:
      !isSurprise && rawPrompt
        ? `${tpl.appearance} Bearing reflects: ${rawPrompt.slice(0, 80)}.`
        : tpl.appearance,
    visualPrompt: `${tpl.visualPrompt}, styled for ${w.genre}`,
    conditionNote: tpl.conditionNote,
    goalOrSecret:
      !isSurprise && rawPrompt
        ? `Pulled into ${w.title} because: ${rawPrompt.slice(0, 130)}.`
        : `Tied to ${w.title}: ${tpl.goalOrSecret}`,
    startingEquipped: { ...tpl.startingEquipped },
    voices: tpl.voices.map((v) => ({ ...v })),
  }));

  return {
    gmReply: isSurprise
      ? `Here are five very different strangers who could walk into "${w.title}" tonight—each with their own worn coat, private flaw, and four bespoke inner voices ready for the CRPG Folio. Pick one to tweak, or let's open the folio directly.`
      : `Built five angles on "${rawPrompt.slice(0, 64)}${rawPrompt.length > 64 ? "…" : ""}" tailored for "${w.title}". Click the silhouette that feels right to refine it, or open it straight into the full CRPG Folio.`,
    quickReplies: [
      "Give the selected character a darker secret",
      "Roll 5 fresh character concepts",
      "Make them older, rougher, and harder to bluff",
    ],
    selectedCharacterId: isSurprise ? null : (characters[0]?.id ?? null),
    characters,
  };
}

export interface MockSessionZeroResult {
  gmReply: string;
  quickReplies: string[];
  patchSummary: string;
  titleSuggestion: string | null;
  genreSuggestion: string | null;
  premiseSuggestion: string | null;
  blueprint: StoryBlueprint;
}

export function buildMockSessionZeroTurn(
  input: SessionZeroChatInput
): MockSessionZeroResult {
  const latestUser =
    [...input.messages].reverse().find((m) => m.role === "user")?.text.trim() ??
    "";
  const lower = latestUser.toLowerCase();
  const userTurnCount = input.messages.filter((m) => m.role === "user").length;
  const castMode: CastMode =
    input.castMode ?? input.existingBlueprint?.castMode ?? "gm-auto";
  const toneDials =
    input.toneDials ??
    input.existingBlueprint?.toneDials ??
    DEFAULT_WORLD_TONE_DIALS;

  const baseTitle = input.title.trim() || "Low Tide at Vesper Pier";
  const baseGenre = input.genre.trim() || "Coastal Literary Noir";
  const basePremise =
    input.premise.trim() ||
    "A rain-soaked signal auditor picks up a dead lighthouse broadcasting tomorrow's casualty list—starting with a name nobody admits knowing.";

  const seeded =
    input.existingBlueprint ??
    buildMockBlueprint({
      title: baseTitle,
      genre: baseGenre,
      premise: basePremise,
      artStyle: input.artStyle,
      openingHook: input.openingHook,
      directorNotes: input.directorNotes,
      toneDials,
      castMode,
      protagonistSeed: input.protagonistSeed,
      castSeeds: input.castSeeds,
      customVoices: input.customVoices,
    });

  const next: StoryBlueprint = {
    ...seeded,
    toneDials,
    castMode,
    location: { ...seeded.location },
    protagonist: {
      ...seeded.protagonist,
      startingGear: [...seeded.protagonist.startingGear],
      startingEquipped: {
        head: seeded.protagonist.startingEquipped?.head ?? "",
        outerwear: seeded.protagonist.startingEquipped?.outerwear ?? "",
        outfit: seeded.protagonist.startingEquipped?.outfit ?? "",
        accessory: seeded.protagonist.startingEquipped?.accessory ?? "",
        leftHand: seeded.protagonist.startingEquipped?.leftHand ?? "",
        rightHand: seeded.protagonist.startingEquipped?.rightHand ?? "",
      },
    },
    cast:
      castMode === "custom"
        ? seeded.cast.map((c) => ({ ...c }))
        : input.castSeeds && input.castSeeds.length > 0
          ? seeded.cast.map((c) => ({ ...c }))
          : [],
    voices: seeded.voices.map((v) => ({ ...v })),
    gmQuestions: seeded.gmQuestions.map((q) => ({ ...q })),
  };

  let titleSuggestion: string | null = null;
  let genreSuggestion: string | null = null;
  let premiseSuggestion: string | null = null;
  const changes: string[] = [];

  if (!input.title.trim() || /(pitch|blank|invent|idea|start|title)/.test(lower)) {
    if (!input.title.trim()) {
      titleSuggestion = "Low Tide at Vesper Pier";
      changes.push("Title");
    }
    if (!input.genre.trim()) {
      genreSuggestion = "Coastal Literary Noir";
      changes.push("Genre");
    }
    if (input.premise.trim().length < 10) {
      premiseSuggestion = basePremise;
      changes.push("Premise");
    }
  }

  let gmReply = "";
  let quickReplies: string[] = [];

  if (/(voice|stat|mind|psyche|disco|inner)/.test(lower)) {
    const twistVoices: StoryVoice[] = [
      {
        id: "salt-memory",
        name: "Salt Memory",
        persona: "Hears ghosts inside wet walls, old tape loops, and buried grudges.",
        color: "#a578d6",
        startingLevel: 6,
      },
      {
        id: "cold-ledger",
        name: "Cold Ledger",
        persona: "Counts exit routes, alibi gaps, and every unpaid debt in the room.",
        color: "#5cb6d4",
        startingLevel: 5,
      },
      {
        id: "red-nerve",
        name: "Red Nerve",
        persona: "Tightens your jaw when the room goes quiet and begs you to strike first.",
        color: "#d05147",
        startingLevel: 5,
      },
      {
        id: "velvet-ruin",
        name: "Velvet Ruin",
        persona: "Loves a devastating line spoken gently enough to leave bruises.",
        color: "#d9a952",
        startingLevel: 4,
      },
    ];
    next.voices = twistVoices;
    changes.push("4 bespoke Inner Voices (20/24 pts)");
    gmReply = `I swapped your inner chorus for four sharper obsessions—Salt Memory (6) leads the room while Cold Ledger and Red Nerve argue over whether to run or crack the seal. Want to spend your remaining 4 points on paranoia, or keep them nimble for Turn 1?`;
    quickReplies = [
      "Give me a darker protagonist flaw",
      "Sharpen the opening hook & danger",
      "Keep the cast mysterious (GM auto)",
    ];
  } else if (/(character|protagonist|flaw|gear|coat|weapon|loadout|equip|dress)/.test(lower)) {
    next.protagonist.flaw = userTurnCount % 2 === 0 ? "Can't Walk Away" : "Hiding a Secret";
    next.protagonist.conditionNote = "Rain-chilled, ink under the nails, pulse too calm for good news.";
    next.protagonist.startingEquipped = {
      head: next.protagonist.startingEquipped?.head || "Worn Oilskin Cap",
      outerwear: "Charcoal Waxed Trench Coat",
      outfit: "Salt-Knitted Wool Sweater",
      accessory: "Tarnished Brass Whistle",
      leftHand: "Waterlogged Field Ledger",
      rightHand: "Cracked Shortwave Receiver",
    };
    next.protagonist.startingGear = Object.values(next.protagonist.startingEquipped).filter(
      (item): item is string => Boolean(item && item.trim())
    );
    changes.push("Protagonist Flaw & all 6 Equipment Slots");
    gmReply = `I outfitted ${next.protagonist.name} head-to-toe—Charcoal Waxed Trench Coat, Tarnished Brass Whistle, and a Cracked Shortwave Receiver in the right hand—plus the flaw "${next.protagonist.flaw}". Paint the Portrait Preview whenever you want to see how they stand. Who or what pushed them out into tonight's storm?`;
    quickReplies = [
      "Pitch a twist for the opening scene",
      "Invent bespoke Disco-style inner voices",
      "Add one dangerous rival NPC",
    ];
  } else if (/(cast|npc|ally|rival|relationship|companion|who)/.test(lower)) {
    const rivalName = userTurnCount % 2 === 0 ? "Warden Solis" : "Sera Kell";
    const newNpc: StoryBlueprint["cast"][number] = {
      id: slugifyVoiceId(rivalName),
      name: rivalName,
      role: userTurnCount % 2 === 0 ? "Dockside Inquisitor" : "Night Ferry Broker",
      bio: `Knows the exact lie that brought ${next.protagonist.name} back—and keeps it folded inside their cuff.`,
      visualPrompt: `Atmospheric impasto oil portrait of ${rivalName}, sharp coat collar under warm amber streetlamp`,
      accentColor: "#d05147",
      relationship: "rival",
    };
    if (castMode === "custom" || /(add|pin|create|make|give me)/.test(lower)) {
      next.castMode = "custom";
      next.cast = next.cast.some((c) => c.id === newNpc.id)
        ? next.cast
        : [...next.cast.slice(0, 5), newNpc];
      changes.push(`Pinned Rival NPC (${rivalName})`);
      gmReply = `I pinned ${rivalName} as a starting Rival in your Cast Dossier—they already know the story you're trying to bury tonight. Should we lock your opening scene around meeting them, or keep them lurking one turn off-stage?`;
    } else {
      changes.push("Kept Cast Mode as GM Auto");
      gmReply = `I've left Cast Mode on GM Auto so I can weave strangers, rivals, and allies naturally into play instead of spoiling them early. If you ever want to pin someone specific—like a lover, debt-collector, or suspect—just tell me and I'll add them. What kind of tension hits first on Turn 1?`;
    }
    quickReplies = [
      "Open mid-confrontation with that tension",
      "Flesh out my protagonist's gear & flaw",
      "Make the tone bleaker and tighter",
    ];
  } else if (/(twist|hook|opening|scene|dark|bleak|gritty|humor|gallows|tension|sharp)/.test(lower)) {
    const twists = [
      `Midnight bells stall twice while your own cracked receiver plays back a voice reciting tomorrow's casualty ledger—ending with ${next.protagonist.name}'s initials underlined in fresh red wax.`,
      `You step through the rain-slick door to find the lamp still warm, a chair kicked sideways, and a sealed envelope bearing your handwriting from six years ago.`,
      `Every witness in the room swears the tide bell rang only once—yet salt water is steadily rising out of the floorboards beneath the table.`,
    ];
    next.openingHook = twists[userTurnCount % twists.length];
    if (/(dark|bleak|gritty)/.test(lower)) {
      next.directorNotes = `${next.directorNotes ? `${next.directorNotes} ` : ""}Lean into bleak stakes, moral ambiguity, and sharp dry gallows wit.`.trim();
      changes.push("Darker Director Notes");
    }
    changes.push("Opening Hook");
    gmReply = `Done—I sharpened Turn 1 into something harder to walk away from: your folio now opens with real blood-in-the-water immediacy right inside ${next.location.name}. Does that hit the exact pulse you want, or should we tune your protagonist's gear and inner voices next?`;
    quickReplies = [
      "Flesh out my protagonist's coat & gear",
      "Invent bespoke inner voices for this mood",
      "Pin a complicated ally to the cast",
    ];
  } else {
    next.openingHook = `${next.openingHook.split(".")[0]}. ${latestUser.slice(0, 140)}${latestUser.endsWith(".") ? "" : "."}`;
    changes.push("Wove your direction into Opening Hook");
    gmReply = `Good instinct—I braided "${latestUser.slice(0, 72)}${latestUser.length > 72 ? "…" : ""}" directly into the folio's opening tension without overwriting what you already locked. Want me to build matching worn gear and a personal flaw around that, or tighten the inner voices next?`;
    quickReplies = [
      "Flesh out my character & all 6 gear slots",
      "Pitch a sharper Turn 1 twist",
      "Tune the inner voices to match",
    ];
  }

  return {
    gmReply,
    quickReplies,
    patchSummary: changes.join(" · ") || "Refined story folio",
    titleSuggestion,
    genreSuggestion,
    premiseSuggestion,
    blueprint: next,
  };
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
        voiceProfile: { gender: "male", age: "middle", timbre: "measured formal wry" },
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
          voiceProfile: { gender: "female", age: "adult", timbre: "crisp sharp calm" },
        }
      : {
          id: "maren-vance",
          name: "Maren Vance",
          role: "Harbor Archivist",
          bio: "Keeper of tide logs and decommissioned charts. She knows every dead frequency off the outer rocks.",
          visualPrompt: "Weary coastal archivist in damp navy trench coat with ochre brass pin, impasto oil portrait",
          accentColor: "#5cb6d4",
          portraits: {},
          voiceProfile: { gender: "female", age: "middle", timbre: "warm measured weathered" },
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
        voiceProfile: { gender: "female", age: "young", timbre: "bright wry energetic" },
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
          voiceProfile: { gender: "androgynous", age: "adult", timbre: "calm formal quiet" },
        }
      : {
          id: "kestrel",
          name: "Kestrel",
          role: "Night Courier",
          bio: "Runs contraband batteries between the shoals. Smiles hardest when a boat is already taking water.",
          visualPrompt: "Sharp-featured night courier in waxed olive-brown jacket with brass radio earpiece, impasto oil portrait",
          accentColor: "#d9a952",
          portraits: {},
          voiceProfile: { gender: "male", age: "young", timbre: "wry bright conversational" },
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
    ...(bp?.protagonist.traits ?? input.protagonistSeed?.traits
      ? { traits: bp?.protagonist.traits ?? input.protagonistSeed?.traits }
      : {}),
  };
  const presetLoadout = buildDefaultLoadoutForPreset(input.title);
  const explicitEquipped =
    bp?.protagonist.startingEquipped ?? input.protagonistSeed?.startingEquipped;
  const generatedEquipped = EQUIPMENT_SLOT_KEYS.flatMap((slot) => {
    const name = presetLoadout.equipped[slot]?.trim();
    if (!name) return [];
    const meta = presetLoadout.itemCatalog[name] ?? DEFAULT_ITEM_CATALOG[name];
    return [
      {
        slot,
        itemName: name,
        description: meta?.description,
        visualDetail: meta?.visualDetail,
        statBonuses: meta?.statBonuses,
        clueTags: meta?.clueTags,
      },
    ];
  });
  const openingLoadout = resolveOpeningLoadout({
    explicitEquipped,
    explicitStartingGear:
      bp?.protagonist.startingGear ?? input.protagonistSeed?.startingGear,
    generatedEquipped,
    voices,
    defaultCatalog: DEFAULT_ITEM_CATALOG,
    inferMeta: inferItemMeta,
  });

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

  const effectiveFlaw = bp?.protagonist.flaw ?? input.protagonistSeed?.flaw;
  const effectiveTraits = bp?.protagonist.traits ?? input.protagonistSeed?.traits;
  const openingPatch: StatePatch = {
    addInventory: openingLoadout.inventory,
    setFlags: {
      prologue_opened: true,
      lead_active: true,
      ...(bp?.protagonist.goalOrSecret
        ? { protagonist_secret: bp.protagonist.goalOrSecret }
        : {}),
      ...(effectiveFlaw?.trim()
        ? { protagonist_flaw: effectiveFlaw.trim() }
        : {}),
      ...(effectiveTraits?.background?.trim()
        ? { protagonist_background: effectiveTraits.background.trim() }
        : {}),
      ...(effectiveTraits?.vice?.trim()
        ? { protagonist_vice: effectiveTraits.vice.trim() }
        : {}),
      ...(effectiveTraits?.pronouns?.trim()
        ? { protagonist_pronouns: effectiveTraits.pronouns.trim() }
        : {}),
    },
    relationshipDeltas,
    equipChanges: openingLoadout.equipped,
    itemDetails: Object.values(openingLoadout.itemCatalog),
    conditionNote:
      bp?.protagonist.conditionNote?.trim() ||
      input.protagonistSeed?.conditionNote?.trim() ||
      presetLoadout.conditionNote,
  };

  const baseInitial = createInitialGameState(voices);
  const stateSnapshot = applyStatePatch(
    {
      ...baseInitial,
      items: openingLoadout.items,
      inventory: openingLoadout.inventory,
      equippedItemIds: openingLoadout.equippedItemIds,
      equipped: openingLoadout.equipped,
      itemCatalog: openingLoadout.itemCatalog,
    },
    {
      setFlags: openingPatch.setFlags,
      relationshipDeltas,
      conditionNote: openingPatch.conditionNote,
    },
    `Arrived at ${startLocation.name} as the opening broadcast cut through the fog.`,
    1,
    undefined,
    voices
  );
  const effectiveToneDials = bp?.toneDials ?? input.toneDials;
  const directorNote = bp?.directorNotes?.trim() || input.directorNotes?.trim();
  const pinnedNotes: string[] = [];
  if (effectiveToneDials) {
    pinnedNotes.push(`TONE: ${formatToneDialsDirective(effectiveToneDials)}`);
  }
  if (directorNote) {
    pinnedNotes.push(`DIRECTOR: ${directorNote}`);
  }
  if (pinnedNotes.length > 0) {
    stateSnapshot.arcNotes = [...pinnedNotes, ...stateSnapshot.arcNotes].slice(-10);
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
        check: null,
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
              obstacleId: isCinder
                ? "chancellor-ledger"
                : isOrbital
                  ? "pod-four-telemetry"
                  : "maren-margin-entry",
              targetCharacterId: isOrbital ? charB.id : charA.id,
              relevantClueTags: isCinder
                ? ["decree-seal", "court-authority"]
                : isOrbital
                  ? ["reactor-telemetry", "cryo-logs"]
                  : ["harbor-ledger", "tide-tables"],
            }
          : null,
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
              obstacleId: isCinder
                ? "furnace-stair-run"
                : isOrbital
                  ? "glass-corridor-dash"
                  : "harbor-skiff-crossing",
              targetCharacterId: null,
              relevantClueTags: isCinder
                ? ["lockpick"]
                : isOrbital
                  ? ["bulkhead-override"]
                  : ["storm-gate", "cipher-key"],
            }
          : null,
      },
    ],
    statePatch: openingPatch,
    stateSnapshot,
    memorySummary: `Opened at ${startLocation.name}; met ${charA.name} and ${charB.name}.`,
    createdAt: new Date().toISOString(),
    generatedBy: "mock/loom-demo-v1",
    isDraft: false,
    committedAt: new Date().toISOString(),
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
  enableSkillChecks = true,
  enableInnerVoices = story.modelConfig.enableInnerVoices
): Promise<MockBranchResult> {
  const seed = hash(`${story.id}:${parentNode.id}:${choice.id}`);
  const jitter = (seed % 450) - 180;
  const effectiveMs = Math.max(120, latencyMs + jitter);
  await sleepWithAbort(effectiveMs, abortSignal);

  const nextDepth = parentNode.depth + 1;
  const nextTurn = nextDepth + 1;
  const newCharacters: Record<string, CharacterProfile> = {};
  const newLocations: Record<string, LocationProfile> = {};

  const parentWorld = resolveActiveWorld(story, parentNode.id);
  const charIds = Object.keys(parentWorld.characters);
  const locIds = Object.keys(parentWorld.locations);

  let locationId = parentNode.locationId;
  if (choice.risk === "high" || nextDepth % 2 === 1) {
    const candidate = DISCOVERED_LOCATIONS[seed % DISCOVERED_LOCATIONS.length];
    if (!parentWorld.locations[candidate.id]) {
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
    if (!parentWorld.characters[candidate.id]) {
      newCharacters[candidate.id] = { ...candidate, portraits: {} };
      primarySpeaker = candidate.id;
    }
  }

  const locationObj = newLocations[locationId] ?? parentWorld.locations[locationId];
  const charA = newCharacters[primarySpeaker] ?? parentWorld.characters[primarySpeaker];
  const charB = newCharacters[secondarySpeaker] ?? parentWorld.characters[secondarySpeaker];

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

  const voices = parentWorld.voices;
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
      check: null,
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
            obstacleId: `press-${charA?.id ?? "speaker"}-bell`,
            targetCharacterId: charA?.id ?? null,
            relevantClueTags: ["harbor-ledger", "radio-frequency", "harbor-authority"],
          }
        : null,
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
            obstacleId: "breaker-panel-blackout",
            targetCharacterId: null,
            relevantClueTags: ["cipher-key", "bulkhead-override"],
          }
        : null,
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
            obstacleId: "radio-false-code",
            targetCharacterId: null,
            relevantClueTags: ["broadcast-signal", "radio-frequency", "harbor-authority"],
          }
        : null,
    },
  ];

  const choices = candidateChoices.slice(0, choiceCount);
  const memorySummary = isFailedCheck
    ? `Failed ${getVoiceMeta(voices, checkResult?.stat ?? choiceVoiceId).name} at ${locationObj?.name ?? locationId}; tension sharpened.`
    : `Moved to ${locationObj?.name ?? locationId}; ${grantsItem ? `took ${foundItem}` : "pressed the silence"}.`;

  const checkKey = getCheckKey(parentNode.id, choice);
  const effectiveCheck = getEffectiveCheck(choice, voices, enableSkillChecks);
  const voiceId = reflectionVoice(parentNode.id, choice.id, checkResult, enableInnerVoices);
  const checkOutcome = checkResult
    ? {
        checkKey,
        result: checkResult,
        ...(checkResult.kind === "white" && !checkResult.passed && effectiveCheck
          ? {
              failedWhiteRecord: buildFailedWhiteCheckRecord(
                {
                  ...story,
                  characters: { ...parentWorld.characters, ...newCharacters },
                  locations: { ...parentWorld.locations, ...newLocations },
                  voices,
                },
                parentNode,
                choice,
                effectiveCheck,
                nextTurn,
                voices,
                {
                  text: isCriticalFailure
                    ? "Something under the pier answered that sound."
                    : voiceId
                      ? "They knew the question before you opened your mouth."
                      : "A little proof might loosen a tongue.",
                  ...(voiceId ? { voiceId } : {}),
                }
              ),
            }
          : {}),
      }
    : undefined;
  const stateSnapshot = applyStatePatch(
    parentNode.stateSnapshot,
    statePatch,
    memorySummary,
    nextTurn,
    checkOutcome,
    voices
  );

  const discoveries: BranchDiscoveries = {};
  if (Object.keys(newCharacters).length > 0) {
    discoveries.characters = newCharacters;
  }
  if (Object.keys(newLocations).length > 0) {
    discoveries.locations = newLocations;
  }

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
    isDraft: true,
    committedAt: null,
    ...(Object.keys(discoveries).length > 0 ? { discoveries } : {}),
  };

  return { node, newCharacters, newLocations };
}
