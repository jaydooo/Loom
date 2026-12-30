# Loom — Technical Progress Log

## Resume here
- Approved sprint • Sprint 2 (tasks 2A, 2B) — COMPLETE & RELEASED (Sprints 1 + 2 merged to `main` and pushed to GitHub; live Supabase migrated)
- State • AWAITING JUAN
- Boundary • Do NOT begin Sprint 3 until Juan explicitly authorizes it
- Updated • 2026-12-31 01:10 +02:00 · Antigravity (Helium execution)
- Working copy • local branch `main` (fast-forwarded from `sprint-2a-branch-isolation`, pushing to `origin/main`)
- Last verified • Live Postgres 17.12 migration `sprint_2_branch_provenance_and_draft_revisions` applied cleanly (`set search_path = ''` on both RPCs), rolled-back transactional verification passed all 7 RPC checks with `remaining_stories: 0`, `user_profiles: 1`, `usage_events: 10`; local `npm test` (43/43 pass), `tsc --noEmit` 0 errors, `next build --webpack` clean
- In progress • Pushing `main` to GitHub and monitoring Vercel production deployment
- Preserve • Untracked reference docs `Loom-Autonomous.md`, `Loom-Neon-Helium.md`, `loom-critique-showcase.html`; `.loom-data/` untouched
- Review • Security Advisor clean on all Sprint 2 tables/functions (only pre-existing `auth_leaked_password_protection` auth-setting warning noted)
- Checks • `npm test` (43/43 pass, 1227ms), `npm run lint` (0 errors), `npm run build` (clean), live Postgres 17.12 rolled-back RPC transaction (7/7 assertions passed)
- Next action • Wait for Juan
- Limits • Two-tab live browser `409` resync and real paid LLM/image/voice calls not tested in this release pass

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

### Sprint 2B — Protect History During Gear Edits and Rerolls *(checkpointed on `sprint-2a-branch-isolation`)*

#### Design Decision: Revision-Keyed Draft Stamp vs. Multi-Draft Rows per Choice
- **Chosen design:** Stamp each speculative draft node with `parentStateRevision` (a deterministic dual-FNV-1a fingerprint computed by `computeDraftRevisionKey` over gameplay state only) while keeping the existing single draft row per `(parentNodeId, fromChoiceId)` unique index (`story_nodes_branch_unique`).
- **Rejected alternative:** Storing multiple parallel uncommitted draft rows per `(parentNodeId, fromChoiceId, revision)`. Rejected because it breaks the existing DB unique constraint, complicates rewind/cache cleanup, and grows storage across exploratory gear toggling with no gameplay benefit once dice are attempt-locked.
- **What enters `computeDraftRevisionKey`:** `parentNode.id`, `turn`, sorted normalized `stats`, canonical 6-slot `equipped`, sorted `inventory`, owned items' `slot`/`visualDetail`/sorted `statBonuses`, `conditionNote`, sorted `flags`, sorted `relationships`, tuple-serialized `failedWhiteChecks` (`[key, failedAtTurn, statAtFail, inventoryCountAtFail]`), sorted `spentRedChecks`, protagonist identity (`name`/`archetype`/`appearance`), active `voices` (`id`/`name`/`persona`/`startingLevel`), and writer/rules config (`textProvider`/`textModel`/`enableSkillChecks`).
- **Explicitly excluded:** Voice/audio settings (`enableVoiceNarration`, `voiceProvider`, `voiceModel`, `voiceScope`, `voiceAutoPlay`, `narratorVoiceId`, `innerVoicesUseNarrator`), image/UI settings (`imageProvider`, `presentationMode`, `dialogueLayout`, `visualTheme`, `stepReveal`, `showLookaheadPips`, `mockLatencyMs`), and NPC `voiceAssignments`/`voiceProfile`.

#### Intentional Unequip / Re-Equip & Deterministic Replay Rule
- Toggling gear **off and back on inside a single Character Sheet visit** pauses speculative prefetch (`pauseAutoPrefetch={stateOpen || settingsOpen}`), preserves the existing revision cache and server draft untouched, and incurs zero regeneration or API spend.
- Changing gear and closing the Character Sheet overwrites the server's draft row for the new revision and **evicts the replaced revision from the client cache** so later toggling back cleanly regenerates for the reverted loadout instead of hitting a stale `409`.
- **Attempt-locked dice (`deriveAttemptDice`):** Raw `[die1, die2]` values are deterministically derived from `(story.id, story.createdAt, parentNode.id, choice.id, attemptTag)` using a Murmur3-avalanched dual-FNV-1a mix spanning all 36 pairs uniformly. Toggling gear or regenerating drafts **cannot reroll raw dice** (zero roll-scumming), while equipping `+1` gear genuinely shifts `totalBonus`, `oddsPercent` (e.g., `+4` -> `+5` vs `12` moves `42%` -> `58%`), and borderline pass/fail outcomes.
- **Revisit vs. new timeline:** Revisiting an already-committed child skips revision checks completely, replays its exact saved `stateSnapshot`, `checkResult`, prose, and descendants untouched, and renders a muted **`Saved · Passed`**, **`Saved · Failed`**, or **`Visited`** badge in `DialogueTranscript` instead of a misleading live `%` badge.

#### Files Added / Modified in Sprint 2B
- **Added:** `tests/sprint-2b-gear-revisions.test.ts`
- **Modified (14):** `src/lib/game/types.ts`, `src/lib/game/schema.ts`, `src/lib/game/checks.ts`, `src/lib/game/world-lineage.ts`, `src/lib/storage/types.ts`, `src/lib/storage/file-store.ts`, `src/lib/storage/supabase-store.ts`, `supabase/schema.sql`, `src/app/api/stories/[id]/prefetch/route.ts`, `src/app/api/stories/[id]/commit/route.ts`, `src/hooks/useLookaheadEngine.ts`, `src/components/StoryPlayer.tsx`, `src/components/DialogueTranscript.tsx`, `tests/sprint-2a-branch-isolation.test.ts` (+ `docs/loom-progress.md`).
- **SQL migration note (`supabase/schema.sql`):** Added `parent_state_revision text` on `story_nodes` and dropped old 5-arg `loom_commit_node` overload before creating the 7-arg `loom_commit_node` (optional trailing default-null `p_expected_parent_revision`, `p_live_parent_revision`). Legacy rows with `parent_state_revision = NULL` remain readable, rewindable, and cleanly upgrade on draft replacement.

#### Sprint 2B Adversarial Review Findings (All Fixed & Verified)
1. **Postgres `jsonb` key-ordering mismatch in `failedWhiteChecks`:** Reproduced `rev-1t9qtaa-8yyws7 !== rev-1i7raki-1qj16mf` when object keys were reordered. Fixed by tuple-serializing `[key, failedAtTurn, statAtFail, inventoryCountAtFail]` in `computeDraftRevisionKey` + added `QA-2B` regression test.
2. **Cross-visit unequip/re-equip stale client cache (`409` hazard):** Changing gear and closing Sheet overwrote the single server draft row, leaving the old revision stale in `revisionCacheRef`. Fixed by evicting prior revisions for `(parentId, choiceId)` whenever `startPrefetch` runs for a new revision.
3. **Settings `PATCH`-before-prefetch race & `stale_draft_revision` reload:** `handleSaveModelConfig` now waits for server `PATCH` before updating React state for writer/rules changes; `pauseAutoPrefetch` covers `settingsOpen`; `409 stale_draft_revision` relies on `await loadStory({ silent: true })` instead of synchronously reading stale pre-reload state.

#### Sprint 2 Acceptance Criteria Matrix
| Criterion | Status | Evidence |
|---|---|---|
| 2A · 3-branch isolation (B -> A -> C), rewind isolates A & C, 10-voice slot cap preserved | **PASS** | Automated tests (both stores) + live browser checks |
| 2A · Independent `promptHash`-guarded art cache & legacy pre-2A compatibility | **PASS** | Automated tests (both stores + `schema.sql` check) |
| 2A · Stress: idempotent commit, `409` two-tab conflict, rewind guard, late draft, halfway failure | **PASS** (local + simulated) | Automated tests on real `LocalFileStoryStore` + simulated `SupabaseStoryStore` |
| 2B · `+4` -> `+5` vs `12` (`42%` -> `58%`), late old draft rejected, stale commit blocked | **PASS** | Automated tests (both stores + real `prefetch`/`commit` routes) + live browser |
| 2B · Ancestor gear edit preserves visited child, roll, inventory, prose & descendants | **PASS** | Automated tests (both stores) + live browser revisit after stowing coat |
| 2B · Audio/voice/UI settings never invalidate drafts or buy a new roll | **PASS** | Automated test verifying identical revision key & `reuse` decision |
| 2B · Attempt-locked dice (no unequip/re-equip roll-scum) + all 36 pairs covered | **PASS** | `deriveAttemptDice` automated test (600 samples -> 36/36 pairs) |
| 2B · Clear UI separation between revisiting saved outcome & new timeline | **PASS** | Live browser desktop + `390×844` + `320×568` (`Saved · Failed` / `Visited` badges) |
| Live PostgreSQL / Supabase DB RPC execution | **PASS** | Migration `sprint_2_branch_provenance_and_draft_revisions` applied to live Postgres 17.12 (`set search_path = ''`); rolled-back transaction passed all 7 RPC checks (`art_cache` empty init, uncommitted rewind reject, `stale_draft_revision` expected & live rejects, promote draft, idempotent commit, rewind, revisit skip) with `remaining_stories: 0` |
| Two simultaneous live browser tabs `409` banner flow | **UNTESTED** | Covered at contract/store level only |

#### Sprint 2B Verification Record
- `npm test && npm run lint && npm run build`: **43/43 tests pass** (`1180.66ms`), `tsc --noEmit` 0 errors, `next build --webpack` clean.
- Live integrated browser QA (`http://127.0.0.1:3197/play/qa-sprint2-integrated`, disposable temp dir, mock provider, 0 console errors, 0 HTTP ≥ 400):
  - `1470×802`: `42%` -> wear `Salt-Stiffened Oilskin` -> `58%` -> immediate click resolved `IRON NERVE[Challenging: Failure · 3+1+5=9]` with coat worn (`Warden Solis (-1)` only, no `Dr. Sable` / `Dockside Clinic` / `Old Coastal Road`).
  - Reload persisted exact roll receipt & coat.
  - Chronicle rewind -> Choice 1 switched to `SAVED · FAILED` -> stowed coat -> revisited Choice 1 -> original `3+1+5=9` roll & worn coat preserved untouched.
  - Rewound again -> chose unvisited Choice 3 while coat stowed -> `Submerged Causeway / Margin Notes` with `No outer coat` and only `Maren Vance (+1)`.
  - `390×844` & `320×568`: zero horizontal overflow (`350px` / `280px` panel match); screenshot saved at `browser_evidence/43fabd90-70b7-4434-8106-686266c03b51/final_step_30.png`.

---

## Next Planned Task (NOT YET AUTHORIZED)

**Sprint 3 · Make RPG rules explainable (tasks 3A, 3B)** — Wait for Juan's explicit approval before starting:
- **3A · One coat, one item:** Precedence for explicit starting gear/empty slots, stable item identity, avoid duplicate coats from generated descriptions while keeping legitimate loot and identical display names.
- **3B · Make bonuses and retries explainable:** Persistent obstacle IDs, timeline-scoped failed/spent checks, relevant clue/skill unlock conditions (no socks reopening ledger checks), explicit target NPC trust, explicit item effects, common rules path, all 36 dice pairs verified.
