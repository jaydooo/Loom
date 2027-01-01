import type {
  ApiKeyProvider,
  DialogueLayout,
  ImageProviderId,
  ModelConfig,
  TextProviderId,
  VisualTheme,
  VoiceAge,
  VoiceGender,
  VoiceProviderId,
} from "./types";

export interface KeyProviderConnectionMeta {
  id: ApiKeyProvider;
  label: string;
  envVar: string;
  keyUrl?: string;
  supportsText: boolean;
  supportsImage: boolean;
  supportsVoice: boolean;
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
    supportsVoice: false,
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
    supportsVoice: true,
    description:
      "Single key for Gemini text models, Nano Banana / Imagen painting models, and Gemini Flash TTS voice narration.",
    keyPrefixHint: "AIza...",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    envVar: "OPENROUTER_API_KEY",
    keyUrl: "https://openrouter.ai/keys",
    supportsText: true,
    supportsImage: true,
    supportsVoice: false,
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
    supportsVoice: false,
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
    supportsVoice: true,
    description:
      "Any OpenAI-compatible HTTPS or local loopback endpoint (Refuseless keys start with abl_, plus DeepSeek, Ollama, LM Studio, vLLM, Kokoro-FastAPI).",
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    envVar: "ANTHROPIC_API_KEY",
    keyUrl: "https://console.anthropic.com/",
    supportsText: true,
    supportsImage: false,
    supportsVoice: false,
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
    supportsVoice: false,
    description: "Fast Black Forest Labs FLUX 3 image generation via fal.ai.",
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    envVar: "ELEVENLABS_API_KEY",
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
    supportsText: false,
    supportsImage: false,
    supportsVoice: true,
    description:
      "Studio-grade literary voice acting with live voice library discovery and fast Flash / expressive v3 models.",
  },
  {
    id: "fish",
    label: "Fish Audio",
    envVar: "FISH_AUDIO_API_KEY",
    keyUrl: "https://fish.audio/go-api/",
    supportsText: false,
    supportsImage: false,
    supportsVoice: true,
    description:
      "Expressive character narration with a $0 s3-pro-free dev/test tier, production s3-pro / drama-3 models, and live Voice Library discovery.",
  },
  {
    id: "deepinfra",
    label: "DeepInfra",
    envVar: "DEEPINFRA_API_KEY",
    keyUrl: "https://deepinfra.com/dash/api_keys",
    supportsText: false,
    supportsImage: false,
    supportsVoice: true,
    description:
      "Ultra-low-cost hosted open-weight TTS (Kokoro-82M, Qwen3-TTS, Chatterbox) with strong dark-fiction freedom.",
  },
];

export interface VoiceOption {
  id: string;
  label: string;
  note: string;
  gender?: VoiceGender;
  age?: VoiceAge;
  tags?: string[];
}

export interface VoiceProviderMeta {
  id: VoiceProviderId;
  label: string;
  envVar?: string;
  keyUrl?: string;
  description: string;
  defaultBaseUrl?: string;
  models: ModelOption[];
  voices: VoiceOption[];
}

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
        note: "Latest GA Flash-Lite ($0.30 / $2.50 per 1M)",
      },
      {
        id: "gemini-3.1-flash-lite",
        label: "Gemini 3.1 Flash-Lite",
        note: "Cheapest active Flash-Lite ($0.25 / $1.50 per 1M)",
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
        note: "Abliterated · 1M ctx · reasoning: off/low/high/max",
      },
      {
        id: "deepseek-v4.1-flash-abliterated-fast",
        label: "DeepSeek V4.1 Flash Fast (Refuseless)",
        note: "Abliterated · fast tier · reasoning: off/low/high/max",
      },
      {
        id: "glm-5.3-flash-abliterated",
        label: "GLM 5.3 Flash (Refuseless)",
        note: "Abliterated · 1M ctx · reasoning: low/high/max",
      },
      {
        id: "glm-5.3-abliterated",
        label: "GLM 5.3 (Refuseless)",
        note: "Abliterated · flagship · reasoning: low/high/max",
      },
      {
        id: "kimi-k3.1-pro-abliterated",
        label: "Kimi K3.1 Pro (Refuseless)",
        note: "Abliterated · 1M ctx · reasoning: low/high/max",
      },
      {
        id: "gemma-4-26b-storyteller",
        label: "Gemma 4 26B Storyteller (Refuseless)",
        note: "Creative writing · reasoning off by default",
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
        id: "gemini-3.1-flash-lite-image",
        label: "Nano Banana 2 Lite",
        note: "Cheapest active Google image ($0.034 / 1K image)",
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

export const VOICE_PROVIDERS: VoiceProviderMeta[] = [
  {
    id: "off",
    label: "Off (Text Only)",
    description: "No voice synthesis. Stories run silently with text only.",
    models: [],
    voices: [],
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    envVar: "ELEVENLABS_API_KEY",
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
    description:
      "Rich literary narration and acting. Connect your key to browse your full ElevenLabs voice library.",
    models: [
      {
        id: "eleven_flash_v2_5",
        label: "Eleven Flash v2.5",
        note: "Fastest & cheapest ($40 / 1M chars)",
      },
      {
        id: "eleven_v3",
        label: "Eleven v3",
        note: "Expressive acting & audio tags ($80 / 1M chars)",
      },
      {
        id: "eleven_multilingual_v2",
        label: "Multilingual v2",
        note: "Consistent long-form prose ($80 / 1M chars)",
      },
    ],
    voices: [
      {
        id: "JBFqnCBsd6RMkjVDRZzb",
        label: "George",
        note: "Warm British storyteller",
        gender: "male",
        age: "middle",
        tags: ["warm", "british", "calm", "measured", "grounded"],
      },
      {
        id: "onwK4e9ZLuTAKqWW03F9",
        label: "Daniel",
        note: "Steady newsroom baritone",
        gender: "male",
        age: "adult",
        tags: ["deep", "authoritative", "measured", "british", "formal"],
      },
      {
        id: "pNInz6obpgDQGcFmaJgB",
        label: "Adam",
        note: "Deep, grounded narrator",
        gender: "male",
        age: "adult",
        tags: ["deep", "grounded", "calm", "commanding"],
      },
      {
        id: "21m00Tcm4TlvDq8ikWAM",
        label: "Rachel",
        note: "Clear, measured prose",
        gender: "female",
        age: "adult",
        tags: ["clear", "measured", "composed", "calm"],
      },
      {
        id: "EXAVITQu4vr4xnSDxMaL",
        label: "Bella",
        note: "Expressive, intimate tone",
        gender: "female",
        age: "young",
        tags: ["warm", "soft", "gentle", "intimate"],
      },
      {
        id: "ErXwobaYiN019PkySvjV",
        label: "Antoni",
        note: "Crisp conversational edge",
        gender: "male",
        age: "young",
        tags: ["clear", "conversational", "crisp", "bright", "wry"],
      },
      {
        id: "MF3mGyEYCl7XYWbV9V6O",
        label: "Elli",
        note: "Bright, agile character voice",
        gender: "female",
        age: "young",
        tags: ["bright", "energetic", "youthful", "clear"],
      },
    ],
  },
  {
    id: "fish",
    label: "Fish Audio",
    envVar: "FISH_AUDIO_API_KEY",
    keyUrl: "https://fish.audio/go-api/",
    description:
      "Expressive TTS with a free s3-pro-free tier for development & testing, plus production s3-pro and drama-3. Scan voices to browse Fish Audio's Voice Library or leave blank for the default voice.",
    models: [
      {
        id: "s3-pro-free",
        label: "Fish S3 Pro (Free)",
        note: "$0 dev & testing tier (fair-use limits, balanced latency)",
      },
      {
        id: "s3-pro",
        label: "Fish S3 Pro",
        note: "Production flagship (~80ms TTFA, $15 / 1M UTF-8 bytes)",
      },
      {
        id: "s2.1-pro-free",
        label: "Fish S2.1 Pro (Free)",
        note: "$0 legacy S2.1 free tier (fair-use limits)",
      },
      {
        id: "s2.1-pro",
        label: "Fish S2.1 Pro",
        note: "Production S2.1 multi-speaker ($15 / 1M UTF-8 bytes)",
      },
      {
        id: "drama-3",
        label: "Fish Drama 3",
        note: "Most theatrical directed delivery ($50 / 1M UTF-8 bytes)",
      },
    ],
    voices: [
      {
        id: "",
        label: "Default Model Voice",
        note: "Fish Audio default voice — or scan/search the Voice Library below",
      },
      {
        id: "933563129e564b19a115bedd57b7406a",
        label: "Sarah",
        note: "Fish Stock · clear, warm US English",
        gender: "female",
        age: "adult",
        tags: ["clear", "warm", "composed", "conversational"],
      },
      {
        id: "f6a19fe5ab494e1fa51bb1476d583a44",
        label: "Abby",
        note: "Young US English female · bright, natural",
        gender: "female",
        age: "young",
        tags: ["bright", "warm", "conversational", "youthful"],
      },
      {
        id: "91f2fedea8bc4465a6c668b2776be809",
        label: "Claire",
        note: "British female · crisp, poised, polite",
        gender: "female",
        age: "adult",
        tags: ["crisp", "formal", "sharp", "british", "composed"],
      },
      {
        id: "a4c68282850b4568bc92749fa2c16815",
        label: "Hannah",
        note: "Young British female · bright, lively",
        gender: "female",
        age: "young",
        tags: ["bright", "energetic", "british", "wry"],
      },
      {
        id: "23c1b755b9994a68a1d21d6a67562445",
        label: "Evelyn",
        note: "Middle-aged female · warm, calm, measured",
        gender: "female",
        age: "middle",
        tags: ["warm", "gentle", "calm", "soft", "measured"],
      },
      {
        id: "343741ff232043e59418cd26aa16606f",
        label: "Marge",
        note: "Older female · warm, gentle, slightly raspy",
        gender: "female",
        age: "older",
        tags: ["warm", "raspy", "weathered", "soft", "wise"],
      },
      {
        id: "7c071b6011834577bd104f3ee8127011",
        label: "Agnes",
        note: "Senior Northern English female · distinctive, sharp",
        gender: "female",
        age: "older",
        tags: ["sharp", "weathered", "british", "authoritative"],
      },
      {
        id: "bf4a01bacf1b43b188c2c13ebdc77166",
        label: "Marcus",
        note: "Deep male narrator · calm, cinematic",
        gender: "male",
        age: "adult",
        tags: ["deep", "calm", "cinematic", "grounded"],
      },
      {
        id: "0327fdb5da9e4fd782899a8058c8ae2b",
        label: "Victor",
        note: "Authoritative male · deep, calm, measured",
        gender: "male",
        age: "adult",
        tags: ["deep", "authoritative", "measured", "commanding"],
      },
      {
        id: "ca34eae85f3e4916b6c42880c26c3aad",
        label: "Cody",
        note: "Young male · clear, engaging, conversational",
        gender: "male",
        age: "young",
        tags: ["clear", "energetic", "conversational", "bright"],
      },
      {
        id: "8b7f89d0bed044df85e04c6a877e845e",
        label: "Rafe",
        note: "Middle-aged male · deep, raspy, commanding",
        gender: "male",
        age: "middle",
        tags: ["deep", "gravelly", "raspy", "authoritative", "weathered"],
      },
      {
        id: "066a142d53b4412ba0a1bcf65983a2b3",
        label: "Alistair",
        note: "British male · deep, dramatic, refined",
        gender: "male",
        age: "adult",
        tags: ["deep", "dramatic", "british", "formal"],
      },
      {
        id: "bf2d71a2beb7466caaf8a5aa71f23d40",
        label: "Arthur",
        note: "Older male · deep, warm, wise storyteller",
        gender: "male",
        age: "older",
        tags: ["deep", "warm", "wise", "weathered", "calm"],
      },
    ],
  },
  {
    id: "google",
    label: "Google Gemini TTS",
    envVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    description:
      "Reuses your Google AI Studio key for native audio narration (strict moderation on dark/explicit fiction).",
    models: [
      {
        id: "gemini-3.8-flash-tts",
        label: "Gemini 3.8 Flash TTS",
        note: "Studio storytelling & tone direction",
      },
      {
        id: "gemini-3.8-flash-lite-tts",
        label: "Gemini 3.8 Flash-Lite TTS",
        note: "Faster, lower-cost read-aloud",
      },
    ],
    voices: [
      {
        id: "Charon",
        label: "Charon",
        note: "Low, grave noir narrator",
        gender: "male",
        age: "older",
        tags: ["deep", "grave", "weathered", "calm", "brooding"],
      },
      {
        id: "Orus",
        label: "Orus",
        note: "Firm, commanding presence",
        gender: "male",
        age: "middle",
        tags: ["deep", "authoritative", "commanding", "formal"],
      },
      {
        id: "Fenrir",
        label: "Fenrir",
        note: "Intense, gravelly edge",
        gender: "male",
        age: "adult",
        tags: ["gravelly", "raspy", "intense", "dramatic"],
      },
      {
        id: "Kore",
        label: "Kore",
        note: "Composed, crisp delivery",
        gender: "female",
        age: "adult",
        tags: ["composed", "crisp", "sharp", "formal"],
      },
      {
        id: "Aoede",
        label: "Aoede",
        note: "Warm, lyrical cadence",
        gender: "female",
        age: "adult",
        tags: ["warm", "soft", "gentle", "calm"],
      },
      {
        id: "Umbriel",
        label: "Umbriel",
        note: "Quiet, brooding undertone",
        gender: "androgynous",
        age: "adult",
        tags: ["quiet", "soft", "brooding", "calm", "whisper"],
      },
      {
        id: "Puck",
        label: "Puck",
        note: "Wry, quick-witted tone",
        gender: "male",
        age: "young",
        tags: ["wry", "bright", "energetic", "conversational"],
      },
      {
        id: "Leda",
        label: "Leda",
        note: "Youthful, attentive voice",
        gender: "female",
        age: "young",
        tags: ["youthful", "bright", "warm", "gentle"],
      },
    ],
  },
  {
    id: "deepinfra",
    label: "DeepInfra",
    envVar: "DEEPINFRA_API_KEY",
    keyUrl: "https://deepinfra.com/dash/api_keys",
    description:
      "Open-weight TTS API (~$0.80–$1 / 1M chars for Kokoro & Chatterbox) with broad creative freedom for dark fiction.",
    defaultBaseUrl: "https://api.deepinfra.com/v1/openai",
    models: [
      {
        id: "hexgrad/Kokoro-82M",
        label: "Kokoro 82M",
        note: "Ultra-fast, crisp literary narration",
      },
      {
        id: "Qwen/Qwen3-TTS",
        label: "Qwen3-TTS",
        note: "Expressive preset & prompted voices",
      },
      {
        id: "resembleai/chatterbox",
        label: "Chatterbox",
        note: "Dramatic zero-shot expressive acting",
      },
    ],
    voices: [
      {
        id: "bm_george",
        label: "bm_george",
        note: "Kokoro · British male narrator",
        gender: "male",
        age: "middle",
        tags: ["british", "calm", "measured", "warm", "formal"],
      },
      {
        id: "am_michael",
        label: "am_michael",
        note: "Kokoro · American baritone",
        gender: "male",
        age: "adult",
        tags: ["deep", "grounded", "calm", "authoritative"],
      },
      {
        id: "am_fenrir",
        label: "am_fenrir",
        note: "Kokoro · gritty male voice",
        gender: "male",
        age: "middle",
        tags: ["gravelly", "raspy", "weathered", "intense"],
      },
      {
        id: "af_nicole",
        label: "af_nicole",
        note: "Kokoro · intimate female voice",
        gender: "female",
        age: "adult",
        tags: ["soft", "quiet", "whisper", "warm"],
      },
      {
        id: "bf_alice",
        label: "bf_alice",
        note: "Kokoro · British female voice",
        gender: "female",
        age: "adult",
        tags: ["british", "crisp", "formal", "composed"],
      },
      {
        id: "af_heart",
        label: "af_heart",
        note: "Kokoro · warm female lead",
        gender: "female",
        age: "young",
        tags: ["warm", "bright", "clear", "gentle"],
      },
      {
        id: "Ryan",
        label: "Ryan",
        note: "Qwen3-TTS · steady male",
        gender: "male",
        age: "adult",
        tags: ["grounded", "calm", "measured", "clear"],
      },
      {
        id: "Vivian",
        label: "Vivian",
        note: "Qwen3-TTS · sharp female",
        gender: "female",
        age: "young",
        tags: ["sharp", "crisp", "bright", "energetic"],
      },
      {
        id: "Serena",
        label: "Serena",
        note: "Qwen3-TTS · composed female",
        gender: "female",
        age: "middle",
        tags: ["composed", "calm", "warm", "formal"],
      },
      {
        id: "Uncle_Fu",
        label: "Uncle_Fu",
        note: "Qwen3-TTS · older rasp",
        gender: "male",
        age: "older",
        tags: ["raspy", "weathered", "wise", "deep"],
      },
    ],
  },
  {
    id: "custom",
    label: "Custom (OpenAI-Compatible TTS)",
    envVar: "CUSTOM_OPENAI_API_KEY",
    description:
      "Any OpenAI-compatible /audio/speech server (Kokoro-FastAPI, Chatterbox server, Orpheus, local loopback).",
    defaultBaseUrl: "http://127.0.0.1:8880/v1",
    models: [
      {
        id: "kokoro",
        label: "Kokoro (Local/Compatible)",
        note: "Fast self-hosted open-weight voice",
      },
      {
        id: "tts-1",
        label: "tts-1 (Compatible Alias)",
        note: "Standard OpenAI-style alias",
      },
      {
        id: "chatterbox",
        label: "Chatterbox",
        note: "Expressive uncensored self-hosted TTS",
      },
    ],
    voices: [
      {
        id: "onyx",
        label: "onyx",
        note: "Deep narrator alias",
        gender: "male",
        age: "middle",
        tags: ["deep", "authoritative", "grounded", "calm"],
      },
      {
        id: "echo",
        label: "echo",
        note: "Calm resonant voice",
        gender: "male",
        age: "adult",
        tags: ["calm", "measured", "grounded"],
      },
      {
        id: "fable",
        label: "fable",
        note: "Storyteller cadence",
        gender: "androgynous",
        age: "adult",
        tags: ["warm", "dramatic", "wry", "british"],
      },
      {
        id: "nova",
        label: "nova",
        note: "Bright clear voice",
        gender: "female",
        age: "young",
        tags: ["bright", "clear", "energetic", "warm"],
      },
      {
        id: "shimmer",
        label: "shimmer",
        note: "Soft reflective voice",
        gender: "female",
        age: "adult",
        tags: ["soft", "quiet", "warm", "composed"],
      },
      {
        id: "alloy",
        label: "alloy",
        note: "Neutral balanced voice",
        gender: "androgynous",
        age: "adult",
        tags: ["clear", "composed", "measured"],
      },
    ],
  },
];

export const DEFAULT_MODEL_CONFIG: ModelConfig = {
  textProvider: "mock",
  textModel: "loom-demo-v1",
  reasoningEffort: "default",
  imageProvider: "mock",
  imageModel: "loom-oil-demo-v1",
  presentationMode: "framed-card",
  dialogueLayout: "disco-tape",
  visualTheme: "disco-noir",
  enableInnerVoices: true,
  enableSkillChecks: true,
  stepReveal: true,
  showLookaheadPips: false,
  mockLatencyMs: 900,
  enableVoiceNarration: false,
  voiceProvider: "off",
  voiceModel: "",
  voiceScope: "all",
  voiceAutoPlay: true,
  innerVoicesUseNarrator: true,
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

export function getVoiceProviderMeta(id: VoiceProviderId): VoiceProviderMeta {
  return (
    VOICE_PROVIDERS.find((provider) => provider.id === id) ?? VOICE_PROVIDERS[0]
  );
}
