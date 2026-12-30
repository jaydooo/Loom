-- Loom CYOA / Semi-Visual Novel — Supabase Schema
-- Run this in your Supabase SQL Editor, then create a public Storage bucket named "loom-assets".

create table if not exists public.stories (
  id text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  genre text not null,
  premise text not null,
  art_style text not null,
  current_node_id text not null,
  root_node_id text not null,
  model_config jsonb not null,
  voices jsonb,
  protagonist jsonb,
  characters jsonb not null default '{}'::jsonb,
  locations jsonb not null default '{}'::jsonb,
  visited_node_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.stories
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

alter table public.stories
  add column if not exists voices jsonb;

create index if not exists stories_user_id_updated_idx
  on public.stories (user_id, updated_at desc);

create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  default_model_config jsonb,
  encrypted_api_keys text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.story_nodes (
  id text primary key,
  story_id text not null references public.stories(id) on delete cascade,
  parent_node_id text,
  from_choice_id text,
  from_choice_label text,
  depth integer not null default 0,
  scene_title text not null,
  location_id text not null,
  mood text not null,
  narration text not null,
  dialogue jsonb not null default '[]'::jsonb,
  inner_voices jsonb not null default '[]'::jsonb,
  choices jsonb not null default '[]'::jsonb,
  check_result jsonb,
  state_patch jsonb not null default '{}'::jsonb,
  state_snapshot jsonb not null default '{}'::jsonb,
  memory_summary text not null default '',
  generated_by text not null,
  created_at timestamptz not null default now()
);

-- Prevents duplicate rows when multiple devices or prefetches hit the same branch concurrently.
create unique index if not exists story_nodes_branch_unique
  on public.story_nodes (story_id, parent_node_id, from_choice_id)
  where parent_node_id is not null and from_choice_id is not null;

create index if not exists story_nodes_story_idx
  on public.story_nodes (story_id);

create table if not exists public.story_assets (
  id text primary key,
  story_id text not null references public.stories(id) on delete cascade,
  asset_key text not null,
  url text not null,
  content_type text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists story_assets_unique
  on public.story_assets (story_id, asset_key);

-- Enable Row Level Security with strict per-user policies.
alter table public.user_profiles enable row level security;
alter table public.stories enable row level security;
alter table public.story_nodes enable row level security;
alter table public.story_assets enable row level security;

drop policy if exists "user_profiles_select_own" on public.user_profiles;
create policy "user_profiles_select_own" on public.user_profiles
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_profiles_insert_own" on public.user_profiles;
create policy "user_profiles_insert_own" on public.user_profiles
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_profiles_update_own" on public.user_profiles;
create policy "user_profiles_update_own" on public.user_profiles
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "stories_select_own" on public.stories;
create policy "stories_select_own" on public.stories
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "stories_insert_own" on public.stories;
create policy "stories_insert_own" on public.stories
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "stories_update_own" on public.stories;
create policy "stories_update_own" on public.stories
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "stories_delete_own" on public.stories;
create policy "stories_delete_own" on public.stories
  for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "story_nodes_select_own" on public.story_nodes;
create policy "story_nodes_select_own" on public.story_nodes
  for select to authenticated
  using (exists (
    select 1 from public.stories s
    where s.id = story_nodes.story_id and s.user_id = (select auth.uid())
  ));

drop policy if exists "story_nodes_insert_own" on public.story_nodes;
create policy "story_nodes_insert_own" on public.story_nodes
  for insert to authenticated
  with check (exists (
    select 1 from public.stories s
    where s.id = story_nodes.story_id and s.user_id = (select auth.uid())
  ));

drop policy if exists "story_nodes_update_own" on public.story_nodes;
create policy "story_nodes_update_own" on public.story_nodes
  for update to authenticated
  using (exists (
    select 1 from public.stories s
    where s.id = story_nodes.story_id and s.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.stories s
    where s.id = story_nodes.story_id and s.user_id = (select auth.uid())
  ));

drop policy if exists "story_nodes_delete_own" on public.story_nodes;
create policy "story_nodes_delete_own" on public.story_nodes
  for delete to authenticated
  using (exists (
    select 1 from public.stories s
    where s.id = story_nodes.story_id and s.user_id = (select auth.uid())
  ));

drop policy if exists "story_assets_select_own" on public.story_assets;
create policy "story_assets_select_own" on public.story_assets
  for select to authenticated
  using (exists (
    select 1 from public.stories s
    where s.id = story_assets.story_id and s.user_id = (select auth.uid())
  ));

drop policy if exists "story_assets_insert_own" on public.story_assets;
create policy "story_assets_insert_own" on public.story_assets
  for insert to authenticated
  with check (exists (
    select 1 from public.stories s
    where s.id = story_assets.story_id and s.user_id = (select auth.uid())
  ));

drop policy if exists "story_assets_update_own" on public.story_assets;
create policy "story_assets_update_own" on public.story_assets
  for update to authenticated
  using (exists (
    select 1 from public.stories s
    where s.id = story_assets.story_id and s.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.stories s
    where s.id = story_assets.story_id and s.user_id = (select auth.uid())
  ));

drop policy if exists "story_assets_delete_own" on public.story_assets;
create policy "story_assets_delete_own" on public.story_assets
  for delete to authenticated
  using (exists (
    select 1 from public.stories s
    where s.id = story_assets.story_id and s.user_id = (select auth.uid())
  ));

-- Storage setup (public bucket for painted backdrops and portraits).
insert into storage.buckets (id, name, public)
values ('loom-assets', 'loom-assets', true)
on conflict (id) do nothing;

-- Usage & Spend telemetry table (per-user RLS).
create table if not exists public.usage_events (
  id text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  story_id text references public.stories(id) on delete set null,
  kind text not null check (kind in ('text', 'image', 'voice')),
  operation text not null default '',
  provider text not null,
  model text not null default '',
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cached_input_tokens integer not null default 0,
  reasoning_tokens integer not null default 0,
  characters integer not null default 0,
  images integer not null default 0,
  cost_usd double precision not null default 0,
  cost_source text not null default 'estimated' check (cost_source in ('exact', 'estimated', 'free')),
  created_at timestamptz not null default now()
);

create index if not exists usage_events_user_created_idx
  on public.usage_events (user_id, created_at desc);

create index if not exists usage_events_story_created_idx
  on public.usage_events (story_id, created_at desc);

alter table public.usage_events enable row level security;

drop policy if exists "usage_events_select_own" on public.usage_events;
create policy "usage_events_select_own" on public.usage_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "usage_events_insert_own" on public.usage_events;
create policy "usage_events_insert_own" on public.usage_events
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "usage_events_delete_own" on public.usage_events;
create policy "usage_events_delete_own" on public.usage_events
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Sprint 2A: Additive branch provenance & independent art cache columns.
-- Legacy rows keep branch_provenance_version = 1 and is_draft = NULL (classified via visited_node_ids).
alter table public.stories
  add column if not exists branch_provenance_version integer not null default 1;

alter table public.stories
  add column if not exists art_cache jsonb not null default '{}'::jsonb;

alter table public.story_nodes
  add column if not exists is_draft boolean;

alter table public.story_nodes
  add column if not exists committed_at timestamptz;

alter table public.story_nodes
  add column if not exists discoveries jsonb;

-- Sprint 2B: Bind speculative drafts to the parent node's gameplay-state revision.
-- Legacy rows remain NULL and stay fully readable and rewindable.
alter table public.story_nodes
  add column if not exists parent_state_revision text;

drop function if exists public.loom_commit_node(text, uuid, text, text, text);

-- Transactional node commit RPC: validates ownership, parent transition, cursor concurrency,
-- draft revision freshness (uncommitted advances only), idempotency, and draft promotion
-- inside one FOR UPDATE row lock.
create or replace function public.loom_commit_node(
  p_story_id text,
  p_user_id uuid,
  p_node_id text,
  p_mode text default 'advance',
  p_expected_parent_id text default null,
  p_expected_parent_revision text default null,
  p_live_parent_revision text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_node public.story_nodes%rowtype;
  v_already_committed boolean;
  v_now timestamptz := now();
  v_visited jsonb;
begin
  select * into v_story
  from public.stories
  where id = p_story_id
    and (p_user_id is null or user_id = p_user_id)
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select * into v_node
  from public.story_nodes
  where story_id = p_story_id and id = p_node_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  v_visited := coalesce(v_story.visited_node_ids, '[]'::jsonb);
  v_already_committed := case
    when v_node.is_draft is not null then not v_node.is_draft
    else v_visited ? p_node_id
  end;

  if p_mode = 'rewind' then
    if not v_already_committed then
      return jsonb_build_object(
        'status', 'conflict',
        'reason', 'uncommitted_rewind_target',
        'currentNodeId', v_story.current_node_id,
        'visitedNodeIds', v_visited,
        'updatedAt', v_story.updated_at
      );
    end if;

    if v_story.current_node_id is distinct from p_node_id then
      update public.stories
      set current_node_id = p_node_id,
          updated_at = v_now
      where id = p_story_id;
    else
      v_now := v_story.updated_at;
    end if;

    return jsonb_build_object(
      'status', 'committed',
      'wasDraft', false,
      'currentNodeId', p_node_id,
      'visitedNodeIds', v_visited,
      'updatedAt', v_now
    );
  end if;

  if p_expected_parent_id is not null and v_node.parent_node_id is distinct from p_expected_parent_id then
    return jsonb_build_object(
      'status', 'conflict',
      'reason', 'parent_mismatch',
      'currentNodeId', v_story.current_node_id,
      'visitedNodeIds', v_visited,
      'updatedAt', v_story.updated_at
    );
  end if;

  if v_story.current_node_id = p_node_id and v_already_committed then
    return jsonb_build_object(
      'status', 'committed',
      'wasDraft', false,
      'currentNodeId', v_story.current_node_id,
      'visitedNodeIds', v_visited,
      'updatedAt', v_story.updated_at
    );
  end if;

  if p_expected_parent_id is not null and v_story.current_node_id is distinct from p_expected_parent_id then
    return jsonb_build_object(
      'status', 'conflict',
      'reason', 'cursor_mismatch',
      'currentNodeId', v_story.current_node_id,
      'visitedNodeIds', v_visited,
      'updatedAt', v_story.updated_at
    );
  end if;

  if p_expected_parent_id is null and v_node.parent_node_id is distinct from v_story.current_node_id then
    return jsonb_build_object(
      'status', 'conflict',
      'reason', 'parent_mismatch',
      'currentNodeId', v_story.current_node_id,
      'visitedNodeIds', v_visited,
      'updatedAt', v_story.updated_at
    );
  end if;

  if not v_already_committed then
    if p_expected_parent_revision is not null and v_node.parent_state_revision is distinct from p_expected_parent_revision then
      return jsonb_build_object(
        'status', 'conflict',
        'reason', 'stale_draft_revision',
        'currentNodeId', v_story.current_node_id,
        'visitedNodeIds', v_visited,
        'updatedAt', v_story.updated_at
      );
    end if;

    if p_live_parent_revision is not null and v_node.parent_state_revision is not null and v_node.parent_state_revision is distinct from p_live_parent_revision then
      return jsonb_build_object(
        'status', 'conflict',
        'reason', 'stale_draft_revision',
        'currentNodeId', v_story.current_node_id,
        'visitedNodeIds', v_visited,
        'updatedAt', v_story.updated_at
      );
    end if;
  end if;

  update public.story_nodes
  set is_draft = false,
      committed_at = coalesce(committed_at, v_now)
  where story_id = p_story_id and id = p_node_id;

  if not (v_visited ? p_node_id) then
    v_visited := v_visited || jsonb_build_array(p_node_id);
  end if;

  update public.stories
  set current_node_id = p_node_id,
      visited_node_ids = v_visited,
      updated_at = v_now
  where id = p_story_id;

  return jsonb_build_object(
    'status', 'committed',
    'wasDraft', not v_already_committed,
    'currentNodeId', p_node_id,
    'visitedNodeIds', v_visited,
    'updatedAt', v_now
  );
end;
$$;

-- Atomic art cache update RPC: prevents concurrent location/portrait/voice asset writes
-- from clobbering each other inside stories.art_cache.
create or replace function public.loom_upsert_art_cache(
  p_story_id text,
  p_user_id uuid,
  p_kind text,
  p_target_id text,
  p_expression text,
  p_url text,
  p_prompt_hash text default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_cache jsonb;
  v_entry jsonb;
  v_locations jsonb;
  v_characters jsonb;
  v_voices jsonb;
  v_now timestamptz := now();
begin
  select * into v_story
  from public.stories
  where id = p_story_id
    and (p_user_id is null or user_id = p_user_id)
  for update;

  if not found then
    return false;
  end if;

  v_cache := coalesce(v_story.art_cache, '{}'::jsonb);
  v_entry := case
    when p_prompt_hash is not null then jsonb_build_object('url', p_url, 'promptHash', p_prompt_hash)
    else jsonb_build_object('url', p_url)
  end;
  v_locations := v_story.locations;
  v_characters := v_story.characters;
  v_voices := v_story.voices;

  if p_kind = 'location' then
    v_cache := jsonb_set(
      v_cache,
      array['locations'],
      coalesce(v_cache->'locations', '{}'::jsonb) || jsonb_build_object(p_target_id, v_entry),
      true
    );
    if v_locations ? p_target_id then
      v_locations := jsonb_set(v_locations, array[p_target_id, 'imageUrl'], to_jsonb(p_url), true);
    end if;
  elsif p_kind = 'voice' then
    v_cache := jsonb_set(
      v_cache,
      array['voices'],
      coalesce(v_cache->'voices', '{}'::jsonb) || jsonb_build_object(p_target_id, v_entry),
      true
    );
    if jsonb_typeof(v_voices) = 'array' then
      select coalesce(
        jsonb_agg(
          case
            when elem->>'id' = p_target_id then jsonb_set(elem, '{portraitUrl}', to_jsonb(p_url), true)
            else elem
          end
        ),
        '[]'::jsonb
      ) into v_voices
      from jsonb_array_elements(v_voices) elem;
    end if;
  elsif p_kind = 'portrait' then
    if p_expression is null then
      return false;
    end if;
    v_cache := jsonb_set(
      v_cache,
      array['portraits'],
      coalesce(v_cache->'portraits', '{}'::jsonb) || jsonb_build_object(
        p_target_id,
        coalesce(v_cache->'portraits'->p_target_id, '{}'::jsonb) || jsonb_build_object(p_expression, v_entry)
      ),
      true
    );
    if v_characters ? p_target_id then
      v_characters := jsonb_set(
        v_characters,
        array[p_target_id, 'portraits'],
        coalesce(v_characters->p_target_id->'portraits', '{}'::jsonb) || jsonb_build_object(p_expression, to_jsonb(p_url)),
        true
      );
    end if;
  else
    return false;
  end if;

  update public.stories
  set art_cache = v_cache,
      locations = v_locations,
      characters = v_characters,
      voices = v_voices,
      updated_at = v_now
  where id = p_story_id;

  return true;
end;
$$;
