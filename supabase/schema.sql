-- Loom CYOA / Semi-Visual Novel — Supabase Schema
-- Run this in your Supabase SQL Editor, then create a public Storage bucket named "loom-assets".

create table if not exists public.stories (
  id text primary key,
  title text not null,
  genre text not null,
  premise text not null,
  art_style text not null,
  current_node_id text not null,
  root_node_id text not null,
  model_config jsonb not null,
  protagonist jsonb,
  characters jsonb not null default '{}'::jsonb,
  locations jsonb not null default '{}'::jsonb,
  visited_node_ids jsonb not null default '[]'::jsonb,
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

-- Enable Row Level Security with no anon/authenticated policies so access goes strictly
-- through Loom's server-side SUPABASE_SERVICE_ROLE_KEY client.
alter table public.stories enable row level security;
alter table public.story_nodes enable row level security;
alter table public.story_assets enable row level security;

-- Storage setup (public bucket for painted backdrops and portraits).
insert into storage.buckets (id, name, public)
values ('loom-assets', 'loom-assets', true)
on conflict (id) do nothing;
