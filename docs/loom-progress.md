# Loom — Technical Progress Log

## Resume here
- Approved sprint • Sprint 4A Revised and Sprint 3.7 Cancel fix. Juan approved both for production.
- State • Implementation complete. Release via GitHub main and Vercel.
- Boundary • Sprint 4B remains on hold.
- Updated • 2027-01-01 19:06 +0200 · Codex
- Working copy • Based on main at 4f50fbc. Cancel and revised choices are separate commits.
- Last verified • A failed choice reopened after new evidence. Cancel during artwork stopped creation and left no new story in local tests.
- In progress • Check the latest production deployment against the GitHub main commit before resuming.
- Preserve • Local AGENTS.md project context, reference files, real saves and lockfile.
- Review • This release supersedes the original 4A Details and warning design.
- Checks • 96/96 offline tests, type check, build, desktop and mobile browser review passed.
- Next action • Wait for Juan after production verification.
- Limits • No paid model, physical device or live cloud save test. No migration required.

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

### Sprint 3A — One Coat, One Item *(merged to main)*

#### Architecture & Data Model (Additive JSONB Only — Zero SQL Migrations)
- Added `OwnedItem` (`id`, `name`, `slot`, `description`, `visualDetail`, `statBonuses?`, `clueTags?`, `source?`), `EquippableItemMeta.clueTags`, `GameState.items`, `GameState.equippedItemIds`, `StatePatch.addItems`, and `StatePatch.removeItemIds`. Kept `inventory: string[]`, `equipped`, and `itemCatalog` synchronized as backward-compatible mirrors for Sprint 1/2 saves and tests.
- Added strict-JSON-safe `clueTags: z.array(z.string())` on `LLMStartingEquipSchema` and `LLMStatePatchSchema.itemDetails`, plus optional `equippedItemIds` on `UpdateCharacterSchema`.
- Created pure leaf module `src/lib/game/inventory.ts`:
  - `resolveOpeningLoadout`: explicit slot selections (including explicit `null` / `""` bare slots) always win; generated slot descriptions enrich a custom selected item instead of adding a renamed duplicate (e.g. `"Storm-Waxed Trench Coat"` alongside `"Charcoal Waxed Trench Coat"`), while verbatim catalog items keep their own catalog description/bonus; echoes inside `startingGear` / `addInventory` reconcile 1-to-1; genuine extra loot and intentional duplicates remain distinct `OwnedItem`s.
  - `synthesizeLegacyInventory`: Sprint 3A+ saves use authoritative `items` + `equippedItemIds`; pre-3A legacy saves preserve every `inventory` entry (including duplicate coats — zero fuzzy deletion) with deterministic legacy IDs.
  - `buildExplicitEquippedPayload`: emits `null` for explicitly cleared slots once gear is touched in Atelier so bare slots survive creation.
- **Loadout signatures & portrait discipline:** `computeLoadoutSignature` hashes visible appearance + equipped `(name, visualDetail)` tokens only (pack-only loot and stat/clue metadata changes keep signatures identical; swapping between two identically-named coats with different `visualDetail` updates signature and `buildProtagonistBodyPrompt`; re-equipping restores the cached signature). Fixed `StoryPlayer.tsx` corner thumbnail to resolve `portraitsBySignature?.[sig] ?? bodyPortraitUrl` (using an IIFE above JSX rather than a post-return hook).
- **Store & route parity:** `PATCH /api/stories/[id]/character` accepts `equippedItemIds` (400 on unknown ID) and legacy `equipped`, refreshes the `itemCatalog` mirror, and passes `items` into both `LocalFileStoryStore` and `SupabaseStoryStore` without `Set` deduplication collapsing identically-named items.
- **UI:** `NewStoryModal.tsx` tracks `gearTouched` and emits explicit `null`s for cleared slots. `CharacterSheetModal.tsx` keys inventory and equips/stows/swaps strictly by `item.id`, with a word-boundary duplicate hint (`formatDuplicateHint`) distinguishing identically-named items without mid-word slicing.

### Sprint 3B — Make Bonuses and Retries Explainable *(merged to main)*

#### Eligibility, Persistent Obstacles & Unified Rules Gate
- Extended `ChoiceCheck` with optional `obstacleId`, `targetCharacterId`, and `relevantClueTags` (and strict-JSON-safe `LLMChoiceSchema` fields: nullable `obstacleId`, nullable `targetCharacterId`, array `relevantClueTags`).
- Extended `FailedWhiteCheckRecord` with `rulesVersion: 2`, `attemptCount`, `effectiveStatAtFail`, `ownedItemIdsAtFail`, `relevantCluesAtFail`, and `expectedClueTags`, serialized deterministically in `computeDraftRevisionKey` (immune to Postgres `jsonb` key reordering).
- Added `CommitConflictReason: "check_unavailable"` returned by `file-store.ts`, `supabase-store.ts` (cursor-alignment checked first before RPC), and `POST /api/stories/[id]/commit` when promoting an uncommitted draft whose check is `locked_white_check` or `spent_red_check` (never blocking synthetic nodes missing `fromChoiceId` on `parentNode.choices`).
- Implemented unified rules in `src/lib/game/checks.ts` (preserving exact 7-key shape of `getChoiceCheckPresentation` for Sprint 1A parity):
  - `getCheckKey`: scopes recurring checks to `obstacle::<slug>` when `obstacleId` is set, else `${parentNodeId}::${choice.id}`.
  - `expandClueTagAliases`: shared normalization + `clue-` prefix alias stripping used identically by `collectStateClueTags` and `computeCheckModifiers`.
  - `evaluateWhiteCheckStatus`: unrelated items (socks) never reopen v2/clue-tagged checks; swapping an item for a relevant clue reopens even at constant pack count; anti-cheese blocks equipping already-owned boosting gear from reopening while allowing base stat increases or newly acquired boosting gear; legacy pre-3B records keep the inventory-count fallback; player-facing `unlockHint` prefers explicit clue tags over internal `obstacleId` slugs.
  - `evaluateChoiceAction` + `resolveChoiceHotkey`: single gate wired across `DialogueTranscript.tsx`, `StoryPlayer.tsx` (`1`–`9` hotkeys), `useLookaheadEngine.ts` (auto-prefetch, `selectChoice`, `retryFailed`, `retryChoice`, `regenerateBranches`), `prefetch/route.ts` (`409`), and both stores (`commitNode`).
- **Explainable modifiers & target NPC trust:** Removed `ARCHETYPE_ITEM_KEYWORDS` guessing and arbitrary inventory-size `"Field evidence"` fallback from `computeCheckModifiers`. Only (1) equipped gear `statBonuses` deduped by `item.id` (max `+2`), (2) explicit relevant clue item/flag (`+1`), (3) explicit `targetCharacterId` trust/wariness (`+1`/`-1`, or unique name / single-speaker fallback when omitted — never blind `dialogue[0]`), and (4) reopened `"Second attempt"` (`+1`) apply.
- **Writer integration:** Updated `state-engine.ts` (`buildContinuationPrefix` lists owned clue items and active failed/spent obstacles; `buildContinuationPrompt` guides `obstacleId`, `targetCharacterId`, and `relevantClueTags`), `story-generator.ts`, and `mock-story.ts` (using `getEffectiveCheck` so legacy risk-inferred white checks also build full v2 fail records).

#### Audit & Post-QA Findings Fixed
1. `useLookaheadEngine.ts`: Added `modelConfig` to `selectChoice` deps and guarded `retryFailed`, `retryChoice`, and `regenerateBranches` with `evaluateChoiceAction` so blocked checks never prefetch.
2. `checks.ts`: Extracted shared `expandClueTagAliases` so `clue-`-prefixed tags both unlock and award `+1 (clue)`.
3. `story-generator.ts` & `mock-story.ts`: Used `getEffectiveCheck` when building `failedWhiteRecord` on failed white checks.
4. `inventory.ts`: Guarded `resolveOpeningLoadout` so verbatim catalog items (e.g. `Obsidian Envoy Longcoat`) keep their own description/bonus instead of borrowing metadata from a mismatched preset coat.
5. `character/route.ts`: Refreshed and persisted `itemCatalog` mirror alongside `items` and `equippedItemIds`.
6. **Post-QA polish (from live browser pass):** Excluded raw `obstacleId` slug from player-facing `unlockHint` when explicit `relevantClueTags` exist, and replaced raw `.slice(0, 26/28)` with word-boundary `formatDuplicateHint` in `CharacterSheetModal.tsx`.

#### Files Added / Modified in Sprint 3
- **Added:** `src/lib/game/inventory.ts`, `tests/sprint-3a-inventory.test.ts`, `tests/sprint-3b-rules.test.ts`
- **Modified (24):** `docs/loom-progress.md`, `src/app/api/stories/[id]/character/route.ts`, `src/app/api/stories/[id]/commit/route.ts`, `src/app/api/stories/[id]/generate-asset/route.ts`, `src/app/api/stories/[id]/prefetch/route.ts`, `src/app/api/stories/route.ts`, `src/components/CharacterSheetModal.tsx`, `src/components/DialogueTranscript.tsx`, `src/components/NewStoryModal.tsx`, `src/components/StoryPlayer.tsx`, `src/hooks/useLookaheadEngine.ts`, `src/lib/ai/image-generator.ts`, `src/lib/ai/mock-story.ts`, `src/lib/ai/story-generator.ts`, `src/lib/game/checks.ts`, `src/lib/game/protagonist.ts`, `src/lib/game/schema.ts`, `src/lib/game/state-engine.ts`, `src/lib/game/types.ts`, `src/lib/game/world-lineage.ts`, `src/lib/storage/file-store.ts`, `src/lib/storage/supabase-store.ts`, `src/lib/storage/types.ts`, `tests/sprint-1a-checks.test.ts`

#### Sprint 3 Acceptance Criteria Matrix
| Criterion | Status | Evidence |
|---|---|---|
| 3A · Duplicate coat prevented (`Charcoal` vs `Storm-Waxed`), explicit empty slot honored | **PASS** | `tests/sprint-3a-inventory.test.ts` + live Atelier browser creation (`story-02b97fff`: 1 coat, Bareheaded) |
| 3A · Custom coat enriched; verbatim catalog item keeps its own catalog metadata | **PASS** | `resolveOpeningLoadout` + `QA-3A` test |
| 3A · Two identical-name coats stay distinct across stow/equip/reload/remove/rewind | **PASS** | Both stores + real `character` route + live browser `qa-sprint3-coats` (`58%`->`42%` / `72%`->`83%` persisted) |
| 3A · Portrait signature tracks visible loadout only; legacy duplicates untouched | **PASS** | Unit tests covering pack-only loot, metadata edits, different `visualDetail`, and legacy save |
| 3B · Socks don't reopen ledger check; swapping for relevant clue reopens at constant count | **PASS** | `tests/sprint-3b-rules.test.ts` + live browser `qa-sprint3-rules` (Turn 1 Locked -> Turn 2 97% Unlocked, pack count 1 -> 1) |
| 3B · Anti-cheese blocks already-owned stowed gear; base stat & new boosting gear reopen | **PASS** | `tests/sprint-3b-rules.test.ts` |
| 3B · Persistent `obstacleId` keeps spent red check spent; unrelated same-wording check stays open | **PASS** | `tests/sprint-3b-rules.test.ts` + live browser Turn 2 `Spent` |
| 3B · No keyword / pack-size `"Field evidence"` guesses; 2nd speaker uses their trust | **PASS** | `tests/sprint-3b-rules.test.ts` + live browser (`Kestrel wary -1` -> `58%`, not Maren's `92%`) |
| 3B · Exhaustive 36-pair dice verification, Snake Eyes/Boxcars extrema & rounding parity | **PASS** | `tests/sprint-3b-rules.test.ts` across difficulties `[8,10,12,14]` and bonuses `[-6..14]` |
| 3B · Hotkeys `1`–`9`, duplicate submits, prefetch/commit `409` bypass blocked | **PASS** | Unit + real route + simulated Supabase tests + live browser hotkeys `1`/`3` blocked |
| Mobile `390×844` & `320×568` overflow & readability | **PASS** | Live browser (`overflows: []` at both sizes); host-verified screenshot `browser_evidence/20fb8751-cf9b-4ae9-9a52-4a199d8d4699/final_step_55.png` |
| Post-QA polish re-check in live browser (hint text & word-boundary tag) | **UNTESTED** | Covered by unit assertion (`lockedGate.unlockHint`), `tsc --noEmit`, and `next build --webpack` after stopping QA server |
| Live paid LLM/image/voice calls & live Supabase cloud run | **UNTESTED** | Out of scope for offline Sprint 3 (zero SQL migrations added) |

#### Sprint 3 Verification Record
- `npm test`: **63/63 pass** (`1253.11ms`) across 18 suites (Sprint 1A, 2A, 2B, 3A, 3B).
- `npm run lint` (`tsc --noEmit`): 0 errors.
- `npm run build` (`next build --webpack`): clean exit 0.
- Live browser QA (`http://127.0.0.1:3196`, disposable temp dir `/tmp/loom-qa-s3-iiFqLA` subsequently deleted, mock providers, 0 console errors, 0 HTTP ≥ 400; one initial RSC navigation abort `net::ERR_ABORTED` noted):
  - `qa-sprint3-coats` (`1470×802` & `390×844`): confirmed `Bareheaded`, 2 distinct `Charcoal Waxed Trench Coat` items, switching to silk-lined `+1 Velvet Tongue` coat shifted Choice 1 `72% -> 83%` and Choice 2 `58% -> 42%`, persisted across full reload, zero overflow at `390×844`.
  - `qa-sprint3-rules` (`1470×802` & `320×568`): confirmed Choice 1 `Locked` (hotkey `1` blocked), Choice 2 `58%` (`Kestrel wary -1`), Choice 3 `Spent` (hotkey `3` blocked), Turn 2 clue swap at constant pack count `1 -> 1` reopened Choice 1 at `97%` while Choice 3 stayed `Spent`, zero overflow at `320×568`.
  - Live Atelier creation (`story-02b97fff`, `1470×802`): explicit `Charcoal Waxed Trench Coat` + empty `Head` yielded `Bareheaded` and exactly 1 coat in Pack (no `Storm-Waxed Trench Coat` or `Oilskin Harbor Cap`).
- Minor disposable-seeding incident caught & reverted immediately: first seed command omitted `QA_TMP_DIR="$TMP_DIR"` and briefly wrote synthetic `qa-sprint3-coats.json` and `qa-sprint3-rules.json` to `.loom-data/stories/`; both were moved to `/tmp/loom-qa-s3-iiFqLA/stories/` immediately, and `.loom-data/` was verified clean at exact baseline (`stories/` empty, `profiles/local-default.json` 978 B, `usage/local-default.json` 22,955 B).

### Sprint 3.5 — API Provider Compatibility & Resilience *(merged to main)*

#### Scope & Key Fixes
- **Strict per-provider / per-model reasoning efforts (`src/lib/ai/reasoning-options.ts`, `src/lib/game/types.ts`, `src/lib/game/schema.ts`):** Added `"max"` to `ReasoningEffort` & `ReasoningEffortSchema`; enforced Refuseless's documented `off`/`low`/`high`/`max` enum (clamping legacy `"minimal"`/`"medium"` → `"low"`, `"xhigh"` → `"max"`, and omitting `"off"` on models that cannot disable thinking like GLM 5.3 / Kimi K3.1); switched OpenRouter to unified nested `reasoning.effort` only (zero duplicate `reasoning_effort` conflict); refined Google (`gemini-2.5-pro` min `128`, `gemini-3.8-flash` `low`/`medium`/`high`, `gemini-helium` `xhigh`), OpenAI (`gpt-6-luna` / `gpt-6.2-sol`), Anthropic (`low`–`max`), and Runware (`low`–`high`) mappings.
- **Unified error handling, Cloudflare detection & delayed HTTP 200 errors (`src/lib/ai/provider-errors.ts`):** Added `createProviderAwareFetch` (converts Refuseless's documented >10s HTTP `200` error JSON into typed HTTP statuses without breaking SSE streams or normal completions), `detectCloudflareChallenge` (plain-English Cloudflare browser-verification message with zero HTML/secret leaks and zero bypass attempts), actionable messages for Refuseless error codes (`invalid_key_format` `abl_`, `email_unverified`, `insufficient_credits_for_hold`, `model_warming`, `model_busy`, `content_policy_violation`, `model_not_found`), `RetryError` unwrapping, and safe API statuses (never emitting `401`/`409` for upstream provider failures).
- **Provider adapters & story generation resilience (`src/lib/ai/providers.ts`, `src/lib/ai/story-generator.ts`):** Wired `createProviderAwareFetch` and streaming-compatible `createUsageCostMetadataExtractor` (`usage.cost` exact USD) on `openrouter`, `runware`, and `custom`; added Refuseless `prompt_cache_key` affinity on story/Session Zero calls; disabled nested AI SDK retries (`maxRetries: 0`) inside `runWithTransientRetry` so bounded `retry-after` sleeps + transient socket errors retry cleanly with abort support; added one-shot `402 insufficient_credits_for_hold` retry at `4096` tokens and `finishReason: "length"` fallback (switching off thinking on Refuseless models that allow it, detected from both resolved results and thrown `NoObjectGeneratedError`).
- **Discovery, media endpoints & all 10 API routes (`src/lib/ai/model-discovery.ts`, `src/lib/ai/image-generator.ts`, `src/lib/ai/voice-synthesis.ts`, `src/app/api/**`):** Extracted Refuseless `/v1/models` metadata (`reasoning_efforts`, `reasoning_default`, `context_length`, `max_output_tokens`, `abliterated`, `pricing`), clarified Refuseless has no `/images/generations` endpoint, removed unused `redactSecret` in `voice-synthesis.ts`, and standardized all 10 API route `catch` handlers on `toProviderApiErrorResponse`.
- **Gentle lookahead & Settings UI (`src/hooks/useLookaheadEngine.ts`, `src/components/ModelSettingsModal.tsx`, `src/lib/game/model-catalog.ts`):** Added concurrency cap of `2` for background auto-prefetches on Refuseless only (clicked choices still run immediately); updated official Refuseless presets and `abl_` key note; passed `customBaseUrl` and discovered `reasoningEfforts` into Settings' Reasoning Effort stepper with legacy normalization; added Refuseless text-only note under custom image Base URL.

#### Verification Record (Sprint 3.5)
- `npm test`: **76/76 pass** (`1330.8ms`) across 22 suites (including 13 new tests in `tests/sprint-3.5-provider-compatibility.test.ts`).
- `npm run lint` (`tsc --noEmit`): 0 errors.
- `npm run build` (`next build --webpack`): clean exit 0.
- Initial test run caught 2 real SDK integration issues before final pass: (1) AI SDK default internal retries bypassed custom `sleepFn` / `retry-after` clamping (fixed with `maxRetries: 0` + network error retry classification), and (2) `Output.json()` throws `NoObjectGeneratedError` carrying `finishReason: "length"` before returning (fixed by checking `primaryErr.finishReason`).
- Live browser QA (`http://localhost:3195`, built-in `webview_browser` via `Model: "flash"`, disposable temp dir `/tmp/loom-qa-s35-SCGRAM` subsequently deleted, mock providers, 0 console errors, 0 HTTP ≥ 400 across 46 requests):
  - **Root cause of earlier `DevToolsActivePort` errors:** Previous two browser invocations omitted `Model: "flash"`, causing the subagent to attempt `mcp_chrome_devtools` instead of Antigravity's built-in `webview_browser`. Zero user Chrome/system settings were modified.
  - **Desktop (`1470×802`):** Custom (OpenAI-Compatible) showed `https://api.refuseless.com/v1` and all 7 official presets (`DeepSeek V4.1 Flash`, `DeepSeek V4.1 Flash Fast`, `GLM 5.3 Flash`, `GLM 5.3`, `Kimi K3.1 Pro`, `Gemma 4 26B Storyteller`, `DeepSeek Flash (Direct)`). `deepseek-v4.1-flash-abliterated` cycled strictly `Provider Default → Off (None) → Low → High → Max`. `glm-5.3-abliterated` cycled strictly `Provider Default → Low → High → Max` with the no-disable description. OpenRouter confirmed `Max`. Google Gemini `gemini-3.8-flash` cycled strictly `Provider Default → Low → Medium → High`. Painting → Custom (Refuseless URL) displayed the text-only helper note under Base URL.
  - **Mobile (`390×844`):** `html`, `body`, and `dialog` boxes all measured `390×844` with all inputs/buttons inside `x = 20..370` (zero horizontal overflow). Pre-existing ellipsis truncation noted on `CUSTOM (OPENAI-COMPATIB...`, header subtitle, and long preset notes. Host-verified screenshot: `browser_evidence/0b7e2497-9cf3-4862-9233-b696a0b97b51/final_step_59.png`.

#### Files Added / Modified in Sprint 3.5
- **Added (2):** `src/lib/ai/provider-errors.ts`, `tests/sprint-3.5-provider-compatibility.test.ts`
- **Modified (21):** `docs/loom-progress.md`, `src/app/api/stories/[id]/generate-asset/route.ts`, `src/app/api/stories/[id]/narrate/route.ts`, `src/app/api/stories/[id]/prefetch/route.ts`, `src/app/api/stories/blueprint/route.ts`, `src/app/api/stories/preview-art/route.ts`, `src/app/api/stories/route.ts`, `src/app/api/stories/session-zero/art-vibes/route.ts`, `src/app/api/stories/session-zero/pitch/route.ts`, `src/app/api/stories/session-zero/route.ts`, `src/app/api/voice/preview/route.ts`, `src/components/ModelSettingsModal.tsx`, `src/hooks/useLookaheadEngine.ts`, `src/lib/ai/image-generator.ts`, `src/lib/ai/model-discovery.ts`, `src/lib/ai/providers.ts`, `src/lib/ai/reasoning-options.ts`, `src/lib/ai/story-generator.ts`, `src/lib/ai/voice-synthesis.ts`, `src/lib/game/model-catalog.ts`, `src/lib/game/schema.ts`, `src/lib/game/types.ts`

---

### Sprint 3.6 — Auto-Populated Reasoning Efforts, Default Models & Model Curation

- **Root cause fixed:** Sprint 3.5 left broad catch-all reasoning-effort lists for OpenRouter, OpenAI, Google, Anthropic, and Runware, and `model-discovery.ts` ignored OpenRouter's live `reasoning.supported_efforts`, Anthropic's `capabilities.effort`, Google's `thinking: false`, and Runware's `capabilities` tags.
- **Live auto-population + SDK alignment (`src/lib/ai/reasoning-options.ts`, `src/lib/ai/model-discovery.ts`):**
  - Respected live `supportedEfforts` across **all** non-mock providers (including explicit empty `[]` disabling controls cleanly).
  - Extracted live effort lists from **OpenRouter** (`reasoning.supported_efforts` / `default_effort` / `supported_parameters`), **Anthropic** (`capabilities.effort` / `capabilities.thinking.supported_effort_values`), and **Refuseless** (`reasoning_efforts` / `reasoning.supported_efforts` / `capabilities.effort`).
  - Read live yes/no flags from **Google** (`thinking: false`) and **Runware** (`capabilities`).
  - Aligned built-in fallback tables with official `@ai-sdk/google`, `@ai-sdk/openai`, and `@ai-sdk/anthropic` matrices (fixed `gemini-4-carbon`/`argon` `xhigh` clamping, non-reasoning `gemini-2.0`/`gpt-4o`/`claude-haiku-4-5`, OpenRouter prefix delegation, Runware AIR delegation).
  - Added free public OpenRouter catalog lookup (`fetchOpenRouterPublicEffortIndex`, 4s timeout, 30-min TTL) so brand-new unknown OpenAI/Google/Runware/Anthropic model IDs auto-populate exact effort lists on Refresh without requiring an OpenRouter key.
- **Default Models & Model Curation (`src/lib/client-model-catalog.ts`, `src/components/ModelSettingsModal.tsx`, `src/components/LibraryView.tsx`, `src/components/StoryPlayer.tsx`, `src/components/NewStoryModal.tsx`):**
  - Added additive `enabledTextModels` / `enabledImageModels` maps on `ModelConfig` (JSONB + `localStorage`; zero SQL migrations; ignored by `computeDraftRevisionKey`).
  - Added **Default Models** summary strip in **API Keys** tab with `Change` links and **`Choose Text Models` / `Choose Painting Models`** shortcuts.
  - Added **`My Models` / `Choose Models`** checklist mode (`Select Shown`, `Clear All`, `Show All (Reset)`) plus inline `Efforts: ...` summaries on every text model row, non-interactive `Not Supported` display for non-reasoning models, and persisted discovered catalog cache (`loom_discovered_models_v2`).
  - Distinguished Home Hub (**`Save Defaults & Settings`**) vs in-story (**`Apply to Story`** + **`Also Save as Default`** toggle; curation edits still sync globally across stories).
  - Provider cycling (`ModelSettingsModal`, `NewStoryModal`) now lands on the user's first curated model.
- **Verification:** `npm test` **82/82 pass** (`1318.7ms`, 6 new tests in `tests/sprint-3.6-model-efforts-curation.test.ts`), `tsc --noEmit` 0 errors, `next build --webpack` clean. Built-in `webview_browser` QA on `http://127.0.0.1:3195` passed all 4 checks (`0` console errors, `0` HTTP ≥ 400 across 50 requests, `0` overflowing elements at `390×844`).
- **Shelved work note:** Sprint 4A decision prototype remains safely shelved on local branch `sprint-4a-decision-prototype` (`f8ce238`), untouched by `main`.

---

### Sprint 3.7 — Hybrid & Streamed Progress Indicators (Option A)

- **Added:**
  - `src/lib/stream-progress.ts`: NDJSON milestone stream helpers (`NDJSON_CONTENT_TYPE`, `wantsNdjsonStream`, `encodeNdjsonLine`, `readNdjsonProgressStream` with chunk-safe buffering and plain-JSON fallback).
  - `src/components/LoomProgressBar.tsx`: Loom-styled editorial progress bar (`role="status"`, `aria-live="polite"`, `role="progressbar"` with determinate `%` or reduced-motion-safe indeterminate sweep), live 1s elapsed clock, active model/effort detail, 15s deep-reasoning reassurance note, and **Cancel** button.
  - `tests/sprint-3.7-progress-streaming.test.ts`: 5 new tests verifying chunked mid-line NDJSON parsing, error propagation, plain JSON fallback, backward-compatible `POST /api/stories` JSON `201`, real streamed `opening → art → saving` milestones on `Accept: application/x-ndjson`, and pre-stream `400` validation.
- **Updated:**
  - `src/app/globals.css`: Added reduced-motion-safe `.loom-progress-indeterminate` brass/terracotta sweep animation.
  - `src/app/api/stories/route.ts`: Shared `runCreateStory(onProgress?)` emitting real milestones (*Writing Turn 1 opening scene… → Painting opening scene & portraits (k of N)… → Saving your story…*) over `application/x-ndjson` when requested, while keeping plain JSON responses unchanged.
  - `src/components/NewStoryModal.tsx`: Wired `<LoomProgressBar>`, live model/effort details, and `AbortController` **Cancel** across Pitch 5 Worlds, Paint 3 Samples (live `k of 3` progress), Pitch 5 Characters, Preview Portraits/Scenes, Voice Portrait painting, GM Folio chat, and streamed Begin Story (plus abort-on-close/unmount cleanup).
  - `src/components/DialogueTranscript.tsx`: Added compact live `<LoomProgressBar>` with elapsed timer and model/effort detail when waiting on a selected choice.
  - `src/components/ModelSettingsModal.tsx`: Added compact live `<LoomProgressBar>` when scanning API keys / refreshing text or painting models.
- **Verification:** `npm test` **87/87 pass** (`1464.8ms`), `tsc --noEmit` 0 errors, `next build --webpack` clean. Built-in `webview_browser` QA on `http://127.0.0.1:3195` passed end-to-end creation → Turn 2 play → `390×844` mobile checks with `0` console errors, `0` HTTP ≥ 400, live `[role="progressbar"]` captured on Pitch 5 Worlds (`step_142_shot_1.png`), `POST /api/stories` returning `application/x-ndjson; charset=utf-8` chunked, and `0` horizontal overflow at `390×844`.

---

### Sprint 3.7 follow-up — Cancel during opening artwork (local)

- **Reproduced** on `4f50fbc`. Aborting the real streamed POST handler during painting stopped progress messages but wrote a new story. A partial completion also left a painting on disk after the initial save guard was added.
- **Fixed** in `src/app/api/stories/route.ts`, `src/app/api/stories/preview-art/route.ts`, `src/lib/ai/image-generator.ts` and `src/components/NewStoryModal.tsx`. Request and stream cancellation stop the opening and reach image requests, reference downloads and retries. Late results cannot replace a newer attempt. Cancel disappears at the saving milestone. Once storage begins, the write completes normally.
- **Cleanup** in `src/lib/storage/{types,file-store,supabase-store}.ts` targets only keys uploaded for the cancelled opening after all jobs settle. Reused previews and demo artwork are excluded. Storage failures can still leave an orphan file and are logged. Completed provider usage stays in the account history without a story ID. No schema or save format change.
- **Offline PASS** in `tests/sprint-3.7-progress-streaming.test.ts`. Three regression tests initially failed. Nine focused tests now pass, including delayed responses, reader cancellation, partial cleanup, retry, retained usage and simulated Supabase object removal. Full suite 91/91, type check, production build and whitespace checks passed.
- **Browser PASS** on loopback with disposable local data, demo text, voice off and a delayed local image stub. At 1470×802 and 390×844, four cancellations stopped 20 requests without a new library entry. An 18-second retry reached Turn 1 and showed the 15-second hint. Final build at 390×844 cancelled at 1/5, stopped the remaining four requests, removed the completed upload and kept one usage event without a story ID. Immediate retry completed 5/5, opened Turn 1 and increased the library count from two to three. No browser errors observed. Both test servers stopped.
- **Scope** remains local. The production dashboard showed the prior release ready and current. Private runtime log inspection was blocked by automatic review. No real saves, paid calls, migrations, commits, pushes or deployments. The compact status bars in play and model scans remain informational.

---

## Sprint 4A · Action rows · 2027-01-01 · PASS locally

- **Decision** · Juan selected A after comparing both harbor prototypes. Full-width rows keep the warning and the roll beside their action and let long labels wrap. No prototype routes, alternate layout, test saves or review files were added to the app.
- **Player PASS** · src/components/ChoiceList.tsx and DialogueTranscript.tsx use larger serif actions, quieter mechanics, a diamond and written One attempt warning, and separate Details buttons. One breakdown expands at a time with reduced-motion support. The first action stays reachable on short screens. src/lib/game/model-catalog.ts defaults readiness markers off and keeps existing preferences.
- **Rules PASS** · src/lib/game/choice-details.ts reads the existing gate and saved results. src/lib/game/checks.ts exposes missing clue names without changing eligibility. At the harbor, 3 + 1 gear + 1 trust against 10 showed 83%. 3 + 1 gear against 12 showed 42%. Rewind and replay kept 3 + 6 + 4 = 13. Locked and spent actions blocked digits, checks-off rows stayed plain. Draft outcomes remained hidden.
- **Interaction PASS** · src/components/StoryPlayer.tsx keeps number keys working from Details, with native Enter and Space. Inspected both choices without advancing. A number during Settings or before Skip had no effect. Pressing 1 then 3 during a delayed request advanced once with choice 1. On the phone layout the open and closed Details button measured 68 × 44. Browser pointer activation without hover PASS. Physical touch and a device with reduced motion enabled UNTESTED.
- **Recovery PASS** · src/hooks/useLookaheadEngine.ts handles unreadable responses. A local fixture returned an empty 502 once, displayed safe wording and recovered via Retry on Turn 03. A separate local failure provider exposed per-row errors. Play, Stop and replay worked with a local spoken WAV while a breakdown was open. No paid synthesis, live writing or cloud storage tested.
- **Evidence PASS** · Local review artifact Loom-4A-before-and-after.html embeds 4A-desktop-{before,after}.jpg (1470×802), 4A-phone-{before,after}.jpg (390×844), 4A-details.jpg, 4A-small.jpg (320×568 locked), 4A-landscape.jpg (844×390) and 4A-larger.jpg (125% text). Long actions and voice names wrapped. Extra tall rows need vertical scrolling. The mobile portrait, backdrop, transcript and menu layout were preserved.
- **Offline PASS** · tests/sprint-4a-action-rows.test.ts adds three regression cases. Final npm test passed 94/94. npm run lint, npm run build and git diff --check passed. Local mock data only. No save migration. Prior Cancel changes share the working copy and progress log. Left all edits unstaged for separate review.
- **Demo** · Open the fresh harbor link above while the local server is running. Open Details on 2 and then 3. Only 3 should remain expanded and the turn should still be 03. The local server is disposable. No production changes.
- **Next action** · Wait for Juan. Sprint 4B remains on hold.

---

## Sprint 4A Revised · Thoughts after a setback · 2027-01-01 · PASS locally

- **Decision** · Juan chose the compact original layout. This supersedes the earlier Details, One attempt and Try again later treatments. No advance retry information. The badge and dice now share the difficulty palette of cream for Easy, amber for Medium and red for Challenging or Hard. Text preserves each exact difficulty, voice and odds. Readiness markers default off.
- **Player** · ChoiceList, DialogueTranscript and DiceRollOverlay keep the action first and the transcript and portrait in place. getDecisionRows in checks.ts supplies the same order to clicks and number keys. Spent actions disappear. Only the just-failed repeatable action can leave a dim, noninteractive memory if the scene offers different choices. Returning locked actions use their saved line. New evidence, gear or skill still works through the existing rules. Saved Chronicle branches replay the recorded outcome.
- **Writing** · story-generator.ts requests a short failureReflection in the existing scene call only on failed repeatable rolls. A stable hash of parent and choice picks the check voice about one time in four when voices are enabled. Otherwise the requested text is a private thought. Optional reflection text and speaker live on the failed check record. Existing saves need no migration. If the line is missing or filtered, the choice may appear dim without a line. Turning voices off hides a saved voice aside. The prompt carries the original obstacle ID and clue tags. An earlier test caught a second copy of storage keys in the prompt and passed after the redundant state was removed. A persistent spent ID stays spent even if a later check changes kind. An unrelated or newly invented ID cannot be matched reliably.
- **Offline PASS** · npm test 96/96, npm run lint, npm run build and git diff --check. tests/sprint-4a-action-rows.test.ts exercises both reflection modes through a stubbed writer, one call per scene, serialization, null and invalid lines, branch isolation, returning actions, reroll prevention and shortcuts. tests/sprint-3b-rules.test.ts now expects numbers to match visible rows after removal.
- **Browser PASS** · Disposable harbor scenes with seeded results in the built player. Maren at 83% failed. The dim thought survived key 2 and reload. Ledger at 92% reopened Maren at 97%, cleared the thought and a pointer selection succeeded. Inland Echo spoke the alternative line on a phone and retained it on reload. With voices off the thought remained. A missed skiff at 42% was absent immediately and after the ledger. The next visible action moved to 1. Checks off hid badges. Long voice and action fit 320px horizontally. An invalid 6700ms mock delay produced a validation error. With 4700ms, rapid 1 and 2 showed one wait and advanced only via 1.
- **Review** · Loom-4A-Revised-Review.html outside Git embeds the same scene before and after at 1470×802 and 390×844 plus 4AR-thought and 4AR-voice captures and close-ups. Both demo links above opened on Turn 03. Choose “Maren, move your hand.” and then look for the harbor ledger. Each demo uses a disposable local save and scripted writing. The server is temporary.
- **Limits** · No paid model, live cloud save or physical touch device verified. Writing quality under live generation remains untested. No push or deployment. Preserved the separate Cancel work. Wait for Juan.
