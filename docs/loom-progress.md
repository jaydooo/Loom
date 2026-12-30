# Loom — Technical Progress Log

## Resume here
- Approved sprint • Sprint 2 (tasks 2A, 2B) authorized by Juan under Loom-Autonomous.md
- State • IN PROGRESS
- Boundary • No work on Sprint 3 without explicit approval from Juan
- Updated • 2026-12-31 00:49 +02:00 · Antigravity (Helium execution)
- Working copy • local branch `sprint-2a-branch-isolation`, base revision `8116ad6` (checkpointing 2A next)
- Last verified • Sprint 2A complete & QA'd (32/32 offline tests, `tsc --noEmit`, `next build --webpack`, desktop 1470×802 & mobile 390×844 / 320×568 browser checks, 0 console/HTTP errors)
- In progress • Checkpointing Sprint 2A, then starting Task 2B (revision-bound draft keys, deterministic attempt dice, visited history preservation, Saved vs live check badges)
- Preserve • Untracked reference docs `Loom-Autonomous.md`, `Loom-Neon-Helium.md`, `loom-critique-showcase.html`; `.loom-data/` untouched
- Review • All 10 Sprint 2A QA defects resolved and verified; live Postgres/Supabase DB execution and two-tab live browser 409 resync remain untested locally
- Checks • `npm test` (32/32 pass, 842ms), `npm run lint` (0 errors), `npm run build` (clean); SupabaseStoryStore verified via Postgres-faithful in-memory simulator (not live DB)
- Next action • Commit Sprint 2A checkpoint, then write failing Task 2B regression tests in `tests/sprint-2b-gear-revisions.test.ts`
- Limits • No live cloud DB, no paid/live provider scripts, no pushes or deployments

Durable engineering record for future development sessions. Conversational updates to the Creative Director / Product Owner remain plain-English and executive-level (~1-minute read); detailed technical state, architecture, defects, test commands, and open risks live here.

---

## Working & Communication Conventions

- **Stakeholder role:** Creative Director & Product Owner (non-engineer). Avoid unexplained programming terminology, filenames, code references, implementation details, and technical abbreviations in chat updates. Always explain decisions via options, practical tradeoffs, and a clear recommendation in everyday language.
- **Engineering standards:** Retain full architectural rigor, reproduction-first defect fixing, automated regression tests, type checking, production builds, and live desktop + mobile browser verification.
- **Roadmap authority:** `Loom-Neon-Helium.md` (8 sprints: 1A, 2A–2B, 3A–3B, 4A–4B, 5A–5B, 6A–6B, 7A–7C, 8A–8B).
- **Safety guardrails:**
  - Never touch `.loom-data/` (real local saves/profile/usage). Use temp dirs with `LOOM_STORAGE_BACKEND=local LOOM_DATA_DIR=<tmp>`.
  - Never run paid/live scripts (`test:live`, `test:precommit`, `test:precommit:full-art`) or access production Supabase without explicit approval.
  - Never stage, commit, push, or deploy unless explicitly requested.
  - Preserve untracked reference files `Loom-Neon-Helium.md` and `loom-critique-showcase.html`.
  - Keep `package-lock.json` unmodified and avoid adding npm dependencies unnecessarily.

---

## Repository & Checkpoint State

- **Active branch:** `sprint-2a-branch-isolation` (branched from Sprint 1A commit `8116ad6`)
- **Last committed revision:** `8116ad6` — *Preserve explicit no-roll choices and add offline test harness* (Sprint 1A, 13 files, `+1183 / -171`, atop `origin/main` `9303854`)
- **Sprint 2A status:** Implemented, skeptically QA'd, fixed (10 defects), and verified locally — **uncommitted**, awaiting Product Owner approval to commit and move to Sprint 2B.
- **Untracked files to preserve:** `Loom-Neon-Helium.md`, `loom-critique-showcase.html`, plus Sprint 2A additions `src/lib/game/world-lineage.ts`, `tests/sprint-2a-branch-isolation.test.ts`, and `docs/loom-progress.md`.
- **`.loom-data/` baseline (verified untouched):** `stories/` empty; `profiles/local-default.json` (978 B, Dec 30 16:59); `usage/local-default.json` (22,955 B, Dec 30 18:17).

---

## Completed Sprint Log

### Sprint 1A — Explicit No-Roll Choices & Offline Test Harness (`8116ad6`)

- **Problem:** High-risk choices declared as `checkKind: "none"` could be converted into dice rolls downstream.
- **Solution:** Preserved `Choice.check?: ChoiceCheck | null` end-to-end across normalization, persistence, UI badges, and server-side prefetch roll resolution while maintaining legacy save compatibility.
- **Offline test foundation:** Added zero-dependency Node v26.5.0 native TypeScript test runner (`npm test` via `tests/ts-loader.mjs` `module.registerHooks` resolving `@/` and extensionless relative imports) plus `LocalFileStoryStore(dataRoot)` / `LOOM_DATA_DIR` isolation.
- **QA fixes landed in `8116ad6`:** Whitespace/sentinel `checkStat` fallback to `resolvedTone`; duplicate `choice.id` deduplication; `json-repair` negation guard (`"not red"` / `"no red check"`); stale unvisited rolled draft invalidation when `enableSkillChecks === false`.

### Sprint 2A — Keep Unchosen Events Out of the Known World *(uncommitted)*

#### Architecture & Data Model
- **Baseline vs. branch-scoped discoveries:** Creation-time world entities stay on `story.characters`, `story.locations`, and `story.voices`. Speculative/branch-introduced characters, locations, and inner voices live exclusively inside `node.discoveries` on the introducing `StoryNode`.
- **Draft lifecycle & provenance:** Added `isDraft`, `committedAt`, `discoveries` on `StoryNode`, plus `branchProvenanceVersion: 2` and `artCache` on `Story` (legacy pre-2A nodes without `isDraft` fall back to `visitedNodeIds.includes(node.id)` without claiming lost provenance recovery).
- **Lineage & projection (`src/lib/game/world-lineage.ts`):**
  - `computeVisualPromptHash` / `computeVoicePromptHash`: FNV-1a prompt hashes guarding cached art reuse across branches reusing the same slug.
  - `getNodeLineage` / `isNodeCommitted`: cycle-safe lineage walker and legacy-compatible commit check.
  - `resolveActiveWorld`: derives active-path characters, locations, and voices (enforcing the 10-voice slot cap strictly along the active path) and hydrates prompt-hash-matched URLs from `story.artCache`.
  - `projectStoryForClient`: exposes only active-path entities and committed nodes, stripping raw `artCache` and uncommitted drafts.
  - `resolveNodeLocationLabel`: resolves location titles for visited sibling nodes in Story Chronicle without leaking them into active `story.locations`.
  - `findIntroducingNodeIdForEntity`: routes voice recasting / metadata updates to either baseline or the introducing branch node.
  - `resolvePrefetchDecision`: pure guard preventing wasted generation on committed children (even with `force: true`) and rejecting uncommitted draft parents.
  - `applyVoicesPatchToStory`: updates kept branch voices in place, prunes deleted branch voices from lineage `discoveries.voices`, and promotes a surviving voice to baseline if baseline would become empty (preventing `CLASSIC_DEFAULT_VOICES` resurrection).
- **Storage & SQL parity:**
  - `LocalFileStoryStore` (`src/lib/storage/file-store.ts`): per-story async lock + atomic temp-file rename; draft saves never mutate baseline registries; `commitNode` validates parent transitions, idempotency, cursor concurrency (`cursor_mismatch` / `parent_mismatch` / `uncommitted_rewind_target`), and promotes drafts atomically; `listStories` resolves `coverImageUrl` via `resolveActiveWorld` (`promptHash`-checked).
  - `SupabaseStoryStore` (`src/lib/storage/supabase-store.ts`) + `supabase/schema.sql`: `loom_commit_node` PL/pgSQL RPC (`FOR UPDATE` row locking) and `loom_upsert_art_cache` RPC; draft-only conditional updates in `saveDraftNode`; lineage-walking `promptHash`-checked `coverImageUrl` in `listStories`; dirty discovery node persistence in `updateCharacterState`.
- **API routes & client state:**
  - `POST /api/stories`: stores baseline entities + `branchProvenanceVersion: 2` + initial `artCache`.
  - `GET /api/stories/[id]`: returns `projectStoryForClient(story)`.
  - `POST /api/stories/[id]/prefetch`: uses `resolvePrefetchDecision` (`409` on uncommitted parent; reuses committed child even on `force: true`), generates against `resolveActiveWorld(story, parentNode.id)`, writes drafts with `replaceExisting: decision.replaceExisting`.
  - `POST /api/stories/[id]/commit`: transactional commit/rewind returning `{ node, activeWorld, visitedNodeIds, updatedAt, wasDraft }` or `409 Conflict`.
  - `POST /api/stories/[id]/generate-asset`: rejects uncommitted nodes (`409`), writes reusable art with `promptHash` via `updateAssetUrl`.
  - `POST /api/stories/[id]/narrate`: rejects missing (`404`) or uncommitted (`409`) nodes, resolves casting from `resolveActiveWorld`.
  - `PATCH /api/stories/[id]/character`: rejects uncommitted nodes (`409`), routes voice deletions/edits via `applyVoicesPatchToStory` and character recasting via `findIntroducingNodeIdForEntity`.
  - `useLookaheadEngine.ts` + `StoryPlayer.tsx`: client replaces active `characters`, `locations`, and `voices` from server `activeWorld` on commit/rewind; `regenerateBranches` leaves committed children ready instead of force-regenerating; `commitSeqRef` prevents out-of-order transition overwrites; `ensureAsset` and `handleRepaintVoice` verify `promptHash` before applying async art responses.

#### Files Added / Modified in Sprint 2A
- **Added:** `src/lib/game/world-lineage.ts`, `tests/sprint-2a-branch-isolation.test.ts`, `docs/loom-progress.md`
- **Modified (22):** `src/app/api/stories/route.ts`, `src/app/api/stories/[id]/route.ts`, `src/app/api/stories/[id]/prefetch/route.ts`, `src/app/api/stories/[id]/commit/route.ts`, `src/app/api/stories/[id]/generate-asset/route.ts`, `src/app/api/stories/[id]/narrate/route.ts`, `src/app/api/stories/[id]/character/route.ts`, `src/components/StoryPlayer.tsx`, `src/components/StoryTreeModal.tsx`, `src/components/CharacterSheetModal.tsx`, `src/hooks/useLookaheadEngine.ts`, `src/lib/ai/mock-story.ts`, `src/lib/ai/story-generator.ts`, `src/lib/game/schema.ts`, `src/lib/game/state-engine.ts`, `src/lib/game/types.ts`, `src/lib/storage/file-store.ts`, `src/lib/storage/supabase-store.ts`, `src/lib/storage/types.ts`, `supabase/schema.sql`, `tests/sprint-1a-checks.test.ts`, `tests/ts-loader.mjs`
- **Diff stat (prior to adding this doc):** `22 files changed, 1573 insertions(+), 601 deletions(-)`

#### Sprint 2A Skeptical QA — 10 Defects Reproduced, Fixed & Verified
1. **Postgres `jsonb_set` silent no-op + local missing `portraits` crash:** `loom_upsert_art_cache` used 2-key `jsonb_set` on `'{}'::jsonb`, which silently drops writes in PostgreSQL when intermediate keys (`locations`, `voices`, `portraits`, `characters[id].portraits`) are missing. Fixed in `supabase/schema.sql` with explicit `coalesce(..., '{}'::jsonb) || jsonb_build_object(...)` parent merges; guarded `char.portraits` initialization in `file-store.ts`. Added `pgJsonbSet` parity check + `QA regression #1`.
2. **`SupabaseStoryStore.saveDraftNode` TOCTOU race:** Unconditional `upsert` could overwrite a node concurrently committed between `SELECT` and write. Replaced with conditional draft-only `.update(...).eq("is_draft", true)` (or `.is("is_draft", null)`) plus re-fetch on zero rows and `23505` insert-race handling. Added `QA regression #2` with `onBeforeStoryNodesWrite` hook.
3. **`prefetch` wasted generation on `force: true` for committed child & accepted uncommitted parent:** Extracted `resolvePrefetchDecision` in `world-lineage.ts`, wired into `prefetch/route.ts` and `useLookaheadEngine.ts` (`regenerateBranches`). Added `QA regression #3` calling the real Next.js route handler.
4. **Deleting branch-introduced voice resurrected it (+ empty baseline fallback):** `updateCharacterState` never pruned omitted branch voices from lineage `discoveries.voices`, and leaving `story.voices = []` resurrected `CLASSIC_DEFAULT_VOICES`. Extracted `applyVoicesPatchToStory` and wired into both stores. Added `QA regression #4` on both stores.
5. **`listStories` bypassed `promptHash` & missed ancestor branch locations:** Removed direct `artCache.locations[locId].url` bypass in both stores and added lineage `parent_node_id` walk + `getCachedLocationArtUrl` in `supabase-store.ts`. Added `QA regression #5` on both stores.
6. **`narrate` and `character` routes accepted uncommitted draft `nodeId`:** Added `409 Conflict` guards (and `404` on missing node in `narrate`). Verified via `QA regression #6` on real route handlers.
7. **Client transition/art races, `409` reload UX, accessibility & wrapping:** Added `commitSeqRef`, `setPendingRollTransition(null)`, `loadStory({ silent?: boolean })` resetting `syncState("synced")`, `promptHash` checks in `ensureAsset` and `handleRepaintVoice`, `role="alert"` + `min-h-[36px] px-2 focus-visible:outline-1` on `commitNotice`, `line-clamp-2 break-words` on mobile nameplate, and `break-words` in `StoryTreeModal.tsx`.
8. **Unsanitized `newCharacters` / `newLocations` from model output:** Exported `sanitizeBranchDiscoveries` in `src/lib/ai/story-generator.ts` (trims IDs, slugs fallback from name, drops empty IDs, dedupes, clamps lengths, normalizes hex colors) and trimmed `data.locationId` / `line.speakerId`. Added `QA regression #8`.
9. **Mobile `CharacterSheetModal` `Pack & Cast` horizontal clipping:** Long 86-char branch-discovered physician name expanded implicit `minmax(auto, 1fr)` grid column to `839.05px` inside `350px`/`280px` tabpanel, clipping descriptions, stat badges, and `STOW` buttons. Added `grid-cols-1` and `min-w-0` to both direct children (`Inventory` and `Known Faces`/`Story Flags`).
10. **Mobile `StoryPlayer` hanging portrait bottom-edge overlap:** `-bottom-7` portrait/nameplate clipped the top of the `overflow-y-auto` dialogue viewport (`pt-7`). Raised mobile padding to `pt-9` (`md:pt-0` unchanged); first line now clears portrait bottom by `27px` and nameplate by `36px`.

#### Test Loader Update
- `tests/ts-loader.mjs`: added 4-line fallback appending `.js` for `next/server` and `next/headers` so automated tests can invoke real Next.js App Router handlers directly in Node without mocking or launching a server.

---

## Verification Record (Sprint 2A Final)

- **Pre-fix reproduction (`npm test`):** `23 pass / 9 fail` (confirmed #1 SQL + `file-store` `TypeError`, #2 TOCTOU, #3 `force: true` regeneration, #4 both stores, #5 both stores, #8 missing sanitizer; #6 identified via code inspection prior to fix).
- **Post-fix automated checks:** `npm test && npm run lint && npm run build` — **all exit 0**:
  - `npm test`: **32/32 pass** (`842.38ms`) across Sprint 1A, Sprint 2A `LocalFileStoryStore` (real), Sprint 2A `SupabaseStoryStore` (simulated), real route handlers (`prefetch`, `narrate`, `character`), SQL/sanitizer checks, and legacy pre-2A save test.
  - `npm run lint` (`tsc --noEmit`): 0 errors.
  - `npm run build` (`next build --webpack`): clean production build.
- **Live browser QA (`http://127.0.0.1:3198/play/qa-2a-final`, disposable local dir, mock provider):**
  - 0 console errors, 0 failed network requests (`HTTP >= 400`).
  - Desktop `1470×802`: Choice C isolation (`Known Faces (1)`: Maren Vance only; uncommitted A & B hidden in Chronicle), reload persistence, Chronicle rewind to `Harbor Archive`, keyboard `2` advance to Choice B (86-char physician name, 72-char location, 945-char dialogue), Choice B `Known Faces (2)` isolation and Chronicle keeping visited sibling `Old Coastal Road` while hiding uncommitted A, `Escape` dismissal.
  - Mobile `390×844` & `320×568`: zero document horizontal overflow; post-fix `Pack & Cast` `listitem` widths exactly `350px` / `280px` with unclipped `STOW`, stat badges, `Maren Vance`, `DR. BARTHOLOMEW AUG...`, and `0` scores; scrolled-to-top clearance below portrait `27px` (`36px` below nameplate).
- **Verified screenshot artifacts (conversation `e7c12f67-62cf-4fb0-9d67-e23fa979bf1b`):**
  - Chronicle after visiting two routes (uncommitted third hidden): `browser_evidence/0e0bcd23-7403-401c-a3d4-80bb018ce4c0/final_step_14.png`
  - Pre-fix `320×568` scene stage showing portrait edge overlap: `browser_evidence/6e7614db-f877-4429-8a6d-8a7fbe1714b7/final_step_28.png`
  - Post-fix `320×568` `Pack & Cast` showing resolved clipping: `browser_evidence/6e7614db-f877-4429-8a6d-8a7fbe1714b7/final_step_51.png`

---

## Known Limitations & Untested Areas

1. **Live PostgreSQL / Supabase DB execution (`UNTESTED`):** `supabase/schema.sql` (`loom_commit_node` and `loom_upsert_art_cache` RPCs) has only been verified against a Postgres-faithful in-memory simulator (`pgJsonbSet`, `.is()`, lock ordering, `23505` branch constraints, TOCTOU injection). Apply and test `supabase/schema.sql` against a disposable Postgres/Supabase instance before relying on cloud storage in production.
2. **Two-tab browser conflict UI (`UNTESTED` in browser):** `409 cursor_mismatch` is verified at the store/contract level; end-to-end silent reload and alert banner in two simultaneous live browser tabs have not been exercised.
3. **Default scroll position on very long mobile turns:** Because the dialogue feed auto-scrolls to the bottom of the active turn, a 945-character turn lands partway down the text on `390×844` / `320×568` (cleanly readable, heading clears portrait when scrolled to top).
4. **Deferred to Sprint 2B:** Revision-keyed draft invalidation when equipping/unequipping gear and clicking a choice immediately.

---

## Next Planned Task

**Sprint 2B · Protect history during gear edits and rerolls** (do not start until Sprint 2A checkpoint decision is approved):
- Bind draft generation/lookup/commit to a state/gear revision key so changing gear and immediately picking an option delivers matching prose, gear, and odds.
- Preserve visited descendant history when editing gear on an ancestor node.
- Ensure non-gameplay settings (e.g., audio volume) never invalidate drafts or trigger new rolls.
