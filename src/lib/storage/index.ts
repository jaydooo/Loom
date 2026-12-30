import { LocalFileStoryStore } from "./file-store";
import { SupabaseStoryStore } from "./supabase-store";
import type { StoryStore } from "./types";

let cachedStore: StoryStore | null = null;

export function getStoryStore(): StoryStore {
  if (cachedStore) return cachedStore;

  const forceLocal = process.env.LOOM_STORAGE_BACKEND?.trim() === "local";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!forceLocal && supabaseUrl && supabaseKey) {
    cachedStore = new SupabaseStoryStore(supabaseUrl, supabaseKey);
  } else {
    cachedStore = new LocalFileStoryStore();
  }

  return cachedStore;
}
