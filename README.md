# Loom — Cloud-Synced CYOA / Semi-Visual Novel

**Loom** is a mobile-first, installable PWA combining **semi-visual novel presentation** (atmospheric backdrops, expressive character portraits, dialogue box) with **punchy CYOA pacing**, **Depth-1 speculative choice pre-generation**, **cloud-synced state**, and **hot-swappable AI models**.

---

## Features

- **Depth-1 Speculative Pre-generation:** As soon as a scene appears, Loom fires parallel background requests for every choice (2, 3, 4, or any count). Clicking a ready choice aborts sibling requests (`AbortController`), transitions instantly with the View Transitions API, and immediately begins buffering the next scene's choices.
- **Generate-on-Commit Visuals:** Reusable cast & location registries mean returning scenes switch in 0ms. New locations or unseen character expressions only generate artwork once you actually pick that path.
- **Two Stage Presentations:** Toggle anytime between **Framed Portrait Card** (crisp on tall phones) and **Layered VN Sprite** (transparent bust cutouts, natively supported by Google Nano Banana 3 and the built-in SVG engine).
- **Model-Swappable Mid-Story:** Switch text and image providers/models directly in the stage Settings modal (or enter any custom model ID):
  - **Text:** Demo Engine (zero-key), **Google Gemini** (`gemini-3.8-flash`, `gemini-3.5-flash-lite`), **Anthropic Claude** (`claude-haiku-5-5`, `claude-sonnet-5-6`), **OpenAI** (`gpt-6-luna`, `gpt-6.2-sol`), **OpenRouter**
  - **Images:** Procedural SVG (zero-key), **Google Nano Banana** (`gemini-nano-banana-3`, `gemini-nano-banana-2.1`, `gemini-3.1-flash-image-preview`), **OpenAI GPT Image 2.6** (`gpt-image-2.6-flare`, `gpt-image-2.6-sunburst`), **FLUX via fal.ai** (`blackforestlabs/flux-3/text-to-image`, `fal-ai/flux-3-klein`)
- **Cloud-Synced Persistence:** Automatic dual adapter:
  - **Supabase (`SupabaseStoryStore`):** Activates automatically when `NEXT_PUBLIC_SUPABASE_URL` + key are set. Normalized Postgres tables + Storage bucket (`loom-assets`) let desktop and mobile sync safely with concurrent prefetches.
  - **Local Server Sync (`LocalFileStoryStore`):** Zero-config default (`.loom-data/`) with a per-story async mutex so concurrent prefetches never overwrite each other.
- **Chronicle & Rewind Tree:** Jump back to any visited turn (restoring its exact stat/inventory snapshot) or explore previously pre-generated branches.

---

## Quick Start (Local Demo — Zero API Keys)

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). To test on your phone over local Wi-Fi, run `npm run dev -- -H 0.0.0.0` and open `http://<your-computer-ip>:3000`.

---

## Enabling Live AI Models

Copy `.env.example` to `.env.local` and fill in any provider key(s) you want:

```env
GOOGLE_GENERATIVE_AI_API_KEY=...
ANTHROPIC_API_KEY=...
OPENAI_API_KEY=...
OPENROUTER_API_KEY=...
FAL_KEY=...
```

You can also paste optional browser-local keys directly inside the in-app **Models & Stage Settings** modal without editing `.env.local`.

---

## Enabling Cross-Device Cloud Sync (Supabase + Vercel)

1. Create a Supabase project and run [`supabase/schema.sql`](./supabase/schema.sql) in the SQL Editor.
2. In **Storage**, create a public bucket named `loom-assets`.
3. Add these environment variables to `.env.local` (and your Vercel project settings):

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
APP_PASSCODE=pick-a-personal-passcode
```

4. Deploy to Vercel (or any Next.js host) over HTTPS, then use **Add to Home Screen** on iOS or Android to install Loom as a fullscreen PWA.
