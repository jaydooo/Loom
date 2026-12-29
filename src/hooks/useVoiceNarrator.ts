"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buildVoiceKeyHeader } from "@/lib/client-keys";
import type {
  CharacterProfile,
  ModelConfig,
  VoiceScope,
} from "@/lib/game/types";
import type { Beat } from "@/components/DialogueTranscript";

export function getBeatKey(nodeId: string, beat: Beat, idx: number): string {
  if (beat.kind === "narration") return `${nodeId}-n`;
  if (beat.kind === "dialogue") return `${nodeId}-d-${beat.dialogueIndex}`;
  return `${nodeId}-v-${idx}`;
}

function isBeatEligibleForVoice(beat: Beat, scope: VoiceScope): boolean {
  if (scope === "dialogue-only") return beat.kind === "dialogue";
  if (scope === "narration-only") {
    return beat.kind === "narration" || beat.kind === "voice";
  }
  return true;
}

interface UseVoiceNarratorParams {
  storyId: string;
  nodeId: string | null;
  beats: Beat[];
  visibleCount: number;
  config: ModelConfig | null;
  characters: Record<string, CharacterProfile>;
  enabled: boolean;
}

export function useVoiceNarrator({
  storyId,
  nodeId,
  beats,
  visibleCount,
  config,
  characters,
  enabled,
}: UseVoiceNarratorParams) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipCacheRef = useRef<Map<string, string>>(new Map());
  const inflightRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const lastAutoPlayedRef = useRef<string | null>(null);
  const activeBeatKeyRef = useRef<string | null>(null);
  const enabledRef = useRef(enabled);
  const mountedRef = useRef(true);

  const [playingBeatKey, setPlayingBeatKey] = useState<string | null>(null);
  const [loadingBeatKey, setLoadingBeatKey] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);

  enabledRef.current = enabled;

  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
      audio.onended = null;
      audio.onerror = null;
    }
    activeBeatKeyRef.current = null;
    setPlayingBeatKey(null);
    setLoadingBeatKey(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.onended = null;
        audio.onerror = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      stop();
      setAudioError(null);
    }
  }, [enabled, stop]);

  useEffect(() => {
    stop();
    lastAutoPlayedRef.current = null;
    setAudioError(null);
  }, [nodeId, stop]);

  const fetchBeatAudioUrl = useCallback(
    async (
      targetNodeId: string,
      beat: Beat,
      beatKey: string,
      silentPrefetch = false
    ): Promise<string | null> => {
      if (!config || config.voiceProvider === "off") return null;

      const beatText = beat.kind === "voice" ? beat.voice.text : beat.text;

      const cacheId = [
        targetNodeId,
        beatKey,
        config.voiceProvider,
        config.voiceModel || "",
        config.narratorVoiceId || "",
        config.innerVoicesUseNarrator ? "1" : "0",
        beatText,
      ].join("|");

      const cached = clipCacheRef.current.get(cacheId);
      if (cached) return cached;

      const existing = inflightRef.current.get(cacheId);
      if (existing) return existing;

      const speakerId =
        beat.kind === "dialogue"
          ? beat.speakerId
          : beat.kind === "voice"
            ? beat.voice.stat
            : undefined;
      const styleHint =
        beat.kind === "dialogue"
          ? `Speak as ${characters[beat.speakerId]?.name ?? beat.speakerId}, ${characters[beat.speakerId]?.role ?? "character"}.`
          : beat.kind === "voice"
            ? `Speak as an inner psychological voice (${beat.voice.stat}).`
            : "Speak as a weathered, atmospheric literary noir narrator.";

      const task = (async () => {
        try {
          const res = await fetch(`/api/stories/${storyId}/narrate`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...buildVoiceKeyHeader(config.voiceProvider),
            },
            body: JSON.stringify({
              nodeId: targetNodeId,
              beatKey,
              text: beatText,
              speakerType: beat.kind,
              speakerId,
              styleHint,
              modelConfig: config,
            }),
          });
          const body = (await res.json().catch(() => ({}))) as {
            url?: string;
            error?: string;
          };
          if (!res.ok || !body.url) {
            if (!silentPrefetch && mountedRef.current) {
              setAudioError(body.error || `Voice request failed (${res.status}).`);
            }
            return null;
          }
          clipCacheRef.current.set(cacheId, body.url);
          return body.url;
        } catch (err) {
          if (!silentPrefetch && mountedRef.current) {
            setAudioError(
              err instanceof Error ? err.message : "Could not synthesize voice."
            );
          }
          return null;
        } finally {
          inflightRef.current.delete(cacheId);
        }
      })();

      inflightRef.current.set(cacheId, task);
      return task;
    },
    [storyId, config, characters]
  );

  const playBeatByIndex = useCallback(
    async (index: number, chainNext = false) => {
      if (!nodeId || !config || !enabledRef.current) return;
      const beat = beats[index];
      if (!beat) return;
      const beatKey = getBeatKey(nodeId, beat, index);

      // If user clicked the beat currently playing, stop it.
      if (activeBeatKeyRef.current === beatKey && playingBeatKey === beatKey) {
        stop();
        return;
      }

      stop();
      setAudioError(null);
      setLoadingBeatKey(beatKey);
      activeBeatKeyRef.current = beatKey;

      const url = await fetchBeatAudioUrl(nodeId, beat, beatKey, false);
      if (
        !mountedRef.current ||
        !enabledRef.current ||
        activeBeatKeyRef.current !== beatKey
      ) {
        return;
      }

      setLoadingBeatKey(null);
      if (!url) {
        activeBeatKeyRef.current = null;
        return;
      }

      // Prefetch the next eligible beat within the same scene.
      const nextEligibleIdx = beats.findIndex(
        (b, i) => i > index && isBeatEligibleForVoice(b, config.voiceScope)
      );
      if (nextEligibleIdx !== -1) {
        const nextBeat = beats[nextEligibleIdx];
        void fetchBeatAudioUrl(
          nodeId,
          nextBeat,
          getBeatKey(nodeId, nextBeat, nextEligibleIdx),
          true
        );
      }

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.src = url;
      audio.onended = () => {
        if (!mountedRef.current || activeBeatKeyRef.current !== beatKey) return;
        activeBeatKeyRef.current = null;
        setPlayingBeatKey(null);
        if (chainNext && enabledRef.current && nextEligibleIdx !== -1) {
          void playBeatByIndex(nextEligibleIdx, true);
        }
      };
      audio.onerror = () => {
        if (!mountedRef.current || activeBeatKeyRef.current !== beatKey) return;
        activeBeatKeyRef.current = null;
        setPlayingBeatKey(null);
        setAudioError("Could not play audio clip.");
      };

      try {
        await audio.play();
        if (mountedRef.current && activeBeatKeyRef.current === beatKey) {
          setPlayingBeatKey(beatKey);
        }
      } catch (err) {
        if (mountedRef.current && activeBeatKeyRef.current === beatKey) {
          activeBeatKeyRef.current = null;
          setPlayingBeatKey(null);
          const isAutoplayBlock =
            err instanceof Error && err.name === "NotAllowedError";
          if (!isAutoplayBlock) {
            setAudioError("Audio playback was blocked or unavailable.");
          }
        }
      }
    },
    [nodeId, config, beats, playingBeatKey, stop, fetchBeatAudioUrl]
  );

  const playBeat = useCallback(
    (beatKey: string) => {
      if (!nodeId) return;
      const idx = beats.findIndex(
        (beat, i) => getBeatKey(nodeId, beat, i) === beatKey
      );
      if (idx === -1) return;
      void playBeatByIndex(idx, false);
    },
    [nodeId, beats, playBeatByIndex]
  );

  // Auto-play newly revealed eligible beat (or chain in Full-Scene mode).
  useEffect(() => {
    if (!enabled || !config?.voiceAutoPlay || !nodeId || beats.length === 0) {
      return;
    }

    const cap = Math.min(Math.max(visibleCount, 1), beats.length);

    if (!config.stepReveal) {
      const autoToken = `${nodeId}:full`;
      if (lastAutoPlayedRef.current === autoToken) return;
      const firstEligible = beats.findIndex((b) =>
        isBeatEligibleForVoice(b, config.voiceScope)
      );
      if (firstEligible !== -1) {
        lastAutoPlayedRef.current = autoToken;
        void playBeatByIndex(firstEligible, true);
      }
      return;
    }

    // In step-by-step mode, find the newest visible eligible beat.
    let targetIdx = -1;
    for (let i = cap - 1; i >= 0; i--) {
      if (isBeatEligibleForVoice(beats[i], config.voiceScope)) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) return;
    const beatKey = getBeatKey(nodeId, beats[targetIdx], targetIdx);
    const autoToken = `${nodeId}:${beatKey}`;
    if (lastAutoPlayedRef.current === autoToken) return;
    lastAutoPlayedRef.current = autoToken;
    void playBeatByIndex(targetIdx, false);
  }, [enabled, config, nodeId, beats, visibleCount, playBeatByIndex]);

  return {
    playBeat,
    stop,
    playingBeatKey,
    loadingBeatKey,
    audioError,
    clearAudioError: useCallback(() => setAudioError(null), []),
  };
}
