import type {
  ApiKeyProvider,
  DialogueLayout,
  ImageProviderId,
  ModelConfig,
  TextProviderId,
  VisualTheme,
} from "./types";

export interface KeyProviderConnectionMeta {
  id: ApiKeyProvider;
  label: string;
  envVar: string;
  keyUrl?: string;
  supportsText: boolean;
  supportsImage: boolean;
  description: string;
  keyPrefixHint?: string;
}

export const KEY_PROVIDER_CONNECTIONS: KeyProviderConnectionMeta[] = [
  {
    id: "runware",
    label: "Runware",
    envVar: "RUNWARE_API_KEY",
    keyUrl: "https://my.runware.ai/keys",
    supportsText: true,
    supportsImage: true,
    description:
      "Unified low-cost gateway for both LLM chat completions and image generation (Muse Image 2, Nano Banana, Seedream, FLUX 3).",
  },
  {
    id: "google",
    label: "Google AI Studio",
    envVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    supportsText: true,
    supportsImage: true,
    description:
      "Single key for Gemini text models and Nano Banana / Imagen painting models.",
    keyPrefixHint: "AIza...",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    envVar: "OPENROUTER_API_KEY",
    keyUrl: "https://openrouter.ai/keys",
    supportsText: true,
    supportsImage: true,
    description:
      "Multi-provider router offering both LLM text endpoints and image generation models.",
    keyPrefixHint: "sk-or-v1-...",
  },
  {
    id: "openai",
    label: "OpenAI",
    envVar: "OPENAI_API_KEY",
    keyUrl: "https://platform.openai.com/api-keys",
    supportsText: true,
    supportsImage: true,
    description:
      "Single key for GPT / reasoning text models and GPT Image generation.",
    keyPrefixHint: "sk-...",
  },
  {
    id: "custom",
    label: "Custom (OpenAI-Compatible)",
    envVar: "CUSTOM_OPENAI_API_KEY",
    supportsText: true,
    supportsImage: true,
    description:
      "Any OpenAI-compatible HTTPS or local loopback endpoint (Refuseless, DeepSeek, Ollama, LM Studio, vLLM).",
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    envVar: "ANTHROPIC_API_KEY",
    keyUrl: "https://console.anthropic.com/",
    supportsText: true,
    supportsImage: false,
    description: "Claude models for rich literary prose and fast parallel lookahead.",
    keyPrefixHint: "sk-ant-...",
  },
  {
    id: "fal",
    label: "fal.ai",
    envVar: "FAL_KEY",
    keyUrl: "https://fal.ai/dashboard/keys",
    supportsText: false,
    supportsImage: true,
    description: "Fast Black Forest Labs FLUX 3 image generation via fal.ai.",
  },
];

export interface ModelOption {
  id: string;
  label: string;
  note: string;
}

export interface TextProviderMeta {
  id: TextProviderId;
  label: string;
  envVar?: string;
  keyUrl?: string;
  description: string;
  models: ModelOption[];
}

export interface ImageProviderMeta {
  id: ImageProviderId;
  label: string;
  envVar?: string;
  keyUrl?: string;
  description: string;
  models: ModelOption[];
}

export const TEXT_PROVIDERS: TextProviderMeta[] = [
  {
    id: "mock",
    label: "Demo Engine (Built-in)",
    description:
      "Zero-key interactive story engine so you can test Depth-1 lookahead, portraits, and rewind immediately.",
    models: [
      {
        id: "loom-demo-v1",
        label: "Loom Interactive Demo",
        note: "Reactive multi-beat CYOA, adjustable latency",
      },
    ],
  },
  {
    id: "google",
    label: "Google Gemini",
    envVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    description: "Fast GA Flash lineup with 1M context and prompt caching.",
    models: [
      {
        id: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        note: "Primary GA Flash workhorse",
      },
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite",
        note: "Ultra-low cost for parallel lookahead",
      },
    ],
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    envVar: "ANTHROPIC_API_KEY",
    keyUrl: "https://console.anthropic.com/",
    description: "Strong narrative prose and fast Haiku parallel branching.",
    models: [
      {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        note: "Fastest & cheapest ($0.10 / $0.50 per 1M)",
      },
      {
        id: "claude-sonnet-5-6",
        label: "Claude Sonnet 5.6",
        note: "Richer dialogue & atmosphere ($2 / $10 per 1M)",
      },
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    envVar: "OPENAI_API_KEY",
    keyUrl: "https://platform.openai.com/api-keys",
    description: "High-throughput Luna tier and balanced Sol workhorse.",
    models: [
      {
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        note: "Fast, low-cost lookahead generation",
      },
      {
        id: "gpt-6.2-sol",
        label: "GPT-6.2 Sol",
        note: "Balanced prose & structured reasoning",
      },
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    envVar: "OPENROUTER_API_KEY",
    keyUrl: "https://openrouter.ai/keys",
    description: "Single key to swap across providers or open-weight models.",
    models: [
      {
        id: "google/gemini-3.8-flash",
        label: "Gemini 3.8 Flash (via OpenRouter)",
        note: "Balanced speed & cost",
      },
      {
        id: "anthropic/claude-haiku-5-5",
        label: "Claude Haiku 5.5 (via OpenRouter)",
        note: "Rapid parallel lookahead",
      },
      {
        id: "anthropic/claude-sonnet-5-6",
        label: "Claude Sonnet 5.6 (via OpenRouter)",
        note: "High-craft prose",
      },
      {
        id: "openai/gpt-6-luna",
        label: "GPT-6 Luna (via OpenRouter)",
        note: "High-volume fast tier",
      },
      {
        id: "deepseek/deepseek-v4.1-flash-1214",
        label: "DeepSeek V4.1 Flash 1214 (via OpenRouter)",
        note: "552B MoE · 1M context · ultra-low cache cost",
      },
    ],
  },
  {
    id: "runware",
    label: "Runware",
    envVar: "RUNWARE_API_KEY",
    keyUrl: "https://my.runware.ai/keys",
    description:
      "Unified OpenAI-compatible LLM chat completions sharing the same key as Runware image models.",
    models: [
      {
        id: "zai:glm@5.4",
        label: "GLM 5.4 (via Runware)",
        note: "Fast general-purpose LLM endpoint",
      },
      {
        id: "google:gemini@3.1-pro",
        label: "Gemini 3.1 Pro (via Runware)",
        note: "High-capability narrative reasoning",
      },
      {
        id: "anthropic:claude@opus-4.8",
        label: "Claude Opus 4.8 (via Runware)",
        note: "Rich literary prose via Runware AIR ID",
      },
    ],
  },
  {
    id: "custom",
    label: "Custom (OpenAI-Compatible)",
    envVar: "CUSTOM_OPENAI_API_KEY",
    description:
      "Any OpenAI-compatible Chat Completions endpoint (Refuseless, DeepSeek, Ollama, LM Studio, vLLM).",
    models: [
      {
        id: "deepseek-v4.1-flash-abliterated",
        label: "DeepSeek V4.1 Flash (Refuseless)",
        note: "Confirm exact model ID in your provider dashboard",
      },
      {
        id: "deepseek-flash",
        label: "DeepSeek Flash (Direct)",
        note: "https://api.deepseek.com/v1",
      },
    ],
  },
];

export const IMAGE_PROVIDERS: ImageProviderMeta[] = [
  {
    id: "mock",
    label: "Procedural SVG (Built-in)",
    description:
      "Instant stylized atmospheric backdrops & expressive character bust portraits with zero API cost.",
    models: [
      {
        id: "loom-svg-v1",
        label: "Loom Stylized SVG",
        note: "Supports both Framed Card & Transparent Sprite",
      },
    ],
  },
  {
    id: "google",
    label: "Google Nano Banana",
    envVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    description:
      "Native alpha transparency and multi-reference portrait consistency.",
    models: [
      {
        id: "gemini-nano-banana-3",
        label: "Nano Banana 3",
        note: "Flagship, multi-ref & transparent sprites",
      },
      {
        id: "gemini-nano-banana-2.1",
        label: "Nano Banana 2.1",
        note: "Fast, cost-effective scene art",
      },
      {
        id: "gemini-3.1-flash-image-preview",
        label: "Gemini 3.1 Flash Image",
        note: "Flash-tier native image generation",
      },
    ],
  },
  {
    id: "openai",
    label: "OpenAI GPT Image 2.6",
    envVar: "OPENAI_API_KEY",
    keyUrl: "https://platform.openai.com/api-keys",
    description: "Fast drafts with Flare or detailed artwork with Sunburst.",
    models: [
      {
        id: "gpt-image-2.6-flare",
        label: "GPT Image 2.6 Flare",
        note: "Rapid on-commit generation",
      },
      {
        id: "gpt-image-2.6-sunburst",
        label: "GPT Image 2.6 Sunburst",
        note: "High detail & consistency",
      },
    ],
  },
  {
    id: "fal",
    label: "Black Forest Labs FLUX (fal.ai)",
    envVar: "FAL_KEY",
    keyUrl: "https://fal.ai/dashboard/keys",
    description: "Near-real-time FLUX 3 generation via fal.ai.",
    models: [
      {
        id: "blackforestlabs/flux-3/text-to-image",
        label: "FLUX 3 Text-to-Image",
        note: "High-fidelity illustrations",
      },
      {
        id: "fal-ai/flux-3-klein",
        label: "FLUX 3 Klein",
        note: "Fast, budget high-volume tier",
      },
    ],
  },
  {
    id: "runware",
    label: "Runware",
    envVar: "RUNWARE_API_KEY",
    keyUrl: "https://my.runware.ai/keys",
    description:
      "Low-cost unified image API ($0.01 Muse Image 2, Nano Banana 3, Seedream 5.5, Qwen-Image, FLUX 3) with multi-reference portrait editing.",
    models: [
      {
        id: "meta:muse@image-2",
        label: "Meta Muse Image 2",
        note: "$0.01/image · 1K/2K · surgical @Image1 multi-ref edits",
      },
      {
        id: "google:gemini-nano-banana@3",
        label: "Nano Banana 3 (via Runware)",
        note: "Flagship multi-ref portraits & high fidelity",
      },
      {
        id: "google:nano-banana@2.1",
        label: "Nano Banana 2.1 (via Runware)",
        note: "Balanced multi-turn editing",
      },
      {
        id: "bytedance:seedream@5.5",
        label: "Seedream 5.5 (via Runware)",
        note: "Painterly styles & multi-ref editing",
      },
      {
        id: "alibaba:qwen-image@2.1-pro",
        label: "Qwen-Image 2.1 Pro (via Runware)",
        note: "Unified generation + 10-ref editing",
      },
      {
        id: "bfl:flux@3-image",
        label: "FLUX 3 Image (via Runware)",
        note: "High-detail cinematic scenes",
      },
      {
        id: "bfl:flux@3-image-klein",
        label: "FLUX 3 Klein (via Runware)",
        note: "Ultra-fast budget tier",
      },
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter Images",
    envVar: "OPENROUTER_API_KEY",
    keyUrl: "https://openrouter.ai/keys",
    description:
      "Unified image generation via OpenRouter using the same API key as OpenRouter text models.",
    models: [
      {
        id: "google/gemini-3.1-flash-image-preview",
        label: "Gemini 3.1 Flash Image (via OpenRouter)",
        note: "Fast multimodal image generation",
      },
      {
        id: "bytedance-seed/seedream-4.5",
        label: "Seedream 4.5 (via OpenRouter)",
        note: "Painterly illustrations & scenes",
      },
      {
        id: "openai/gpt-image-1",
        label: "GPT Image 1 (via OpenRouter)",
        note: "Detailed character & scene art",
      },
    ],
  },
  {
    id: "custom",
    label: "Custom (OpenAI-Compatible)",
    envVar: "CUSTOM_OPENAI_API_KEY",
    description:
      "Any OpenAI-compatible /images/generations endpoint sharing your Custom Base URL and key.",
    models: [
      {
        id: "gpt-image-1",
        label: "OpenAI-Compatible Image Model",
        note: "Editable placeholder — replace with your endpoint's model ID",
      },
    ],
  },
];

export interface LayoutOption {
  id: DialogueLayout;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ThemeOption {
  id: VisualTheme;
  label: string;
  description: string;
}

export const DIALOGUE_LAYOUTS: LayoutOption[] = [
  {
    id: "disco-tape",
    label: "Disco Tape",
    shortLabel: "Disco Tape",
    description:
      "Full-height right-hand transcript tape with dimmed past turns and inline numbered choices.",
  },
  {
    id: "sleeper-feed",
    label: "Sleeper Feed",
    shortLabel: "Sleeper Feed",
    description:
      "Pinned portrait & telemetry card beside a crisp floating dialogue feed.",
  },
  {
    id: "bottom-stage",
    label: "Bottom Stage",
    shortLabel: "Bottom Stage",
    description:
      "Wide upper artwork stage with scrolling prose and docked vertical choices below.",
  },
];

export const VISUAL_THEMES: ThemeOption[] = [
  {
    id: "hybrid",
    label: "Hybrid",
    description:
      "Warm editorial serif prose framed by crisp dark-glass hairline borders and restrained telemetry.",
  },
  {
    id: "disco-noir",
    label: "Disco Noir",
    description:
      "Matte charcoal tape, film grain, ivory serif script, terracotta & ochre accents.",
  },
  {
    id: "scifi-hud",
    label: "Sci-Fi HUD",
    description:
      "Translucent glass, scanlines, corner reticle ticks, cyan/amber comms telemetry.",
  },
];

export const DEFAULT_MODEL_CONFIG: ModelConfig = {
  textProvider: "mock",
  textModel: "loom-demo-v1",
  imageProvider: "mock",
  imageModel: "loom-oil-demo-v1",
  presentationMode: "framed-card",
  dialogueLayout: "disco-tape",
  visualTheme: "disco-noir",
  enableInnerVoices: true,
  enableSkillChecks: true,
  stepReveal: true,
  showLookaheadPips: true,
  mockLatencyMs: 900,
};

export interface StoryPreset {
  id: string;
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
  accent: string;
  tagline: string;
  coverImage: string;
}

export const STORY_PRESETS: StoryPreset[] = [
  {
    id: "salt-glass",
    title: "The Salt-Glass Signal",
    genre: "Coastal Literary Noir",
    premise:
      "A decommissioned lighthouse off a fog-choked archipelago begins broadcasting encrypted voice logs dated tomorrow night. You arrive by skiff with a cracked brass receiver and three suspects waiting inside the tide-locked harbor archive.",
    artStyle:
      "Expressive impasto oil-on-canvas painting inspired by Disco Elysium, heavy palette-knife brushwork, amber lamp light against wet slate fog, psychological chiaroscuro portraits",
    accent: "#c95d43",
    tagline: "Fog, wet ink, and tomorrow night's casualty ledger.",
    coverImage: "/demo-art/harbor-archive.jpg",
  },
  {
    id: "cinder-court",
    title: "Cinder Court",
    genre: "Clockwork Intrigue",
    premise:
      "During the night of the Eclipse Ballot, the Automaton Chancellor freezes mid-sentence holding a wax-sealed decree bearing your signature. Before dawn, you must navigate gilded hallways, bribed guildmasters, and a furnace conspiracy beneath the palace.",
    artStyle:
      "Expressive impasto oil-on-canvas fantasy noir, molten copper and obsidian velvet, dramatic chiaroscuro brushwork",
    accent: "#d9a952",
    tagline: "Palace intrigue, brass ghosts, and a forged signature.",
    coverImage: "/demo-art/lantern-gallery.jpg",
  },
  {
    id: "orbital-drift",
    title: "Orbital Drift 09",
    genre: "Deep-Space Noir",
    premise:
      "You wake from cold-sleep forty hours past Jupiter with the reactor humming in a pattern that matches no human diagnostic. The ship's salvage AI claims only one other crew pod opened—yet fresh condensation glistens on the observatory glass.",
    artStyle:
      "Moody oil-painted sci-fi noir, cold petrol-slate brushwork, tarnished amber telemetry glow, psychological atmosphere",
    accent: "#5cb6d4",
    tagline: "Cold steel, silent telemetry, and an unlogged passenger.",
    coverImage: "/demo-art/submerged-causeway.jpg",
  },
];

export function getTextProviderMeta(id: TextProviderId): TextProviderMeta {
  return (
    TEXT_PROVIDERS.find((provider) => provider.id === id) ?? TEXT_PROVIDERS[0]
  );
}

export function getImageProviderMeta(id: ImageProviderId): ImageProviderMeta {
  return (
    IMAGE_PROVIDERS.find((provider) => provider.id === id) ?? IMAGE_PROVIDERS[0]
  );
}
