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
