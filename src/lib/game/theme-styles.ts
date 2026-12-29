import type { InnerVoiceStat, StoryVoice } from "./types";
import { CLASSIC_DEFAULT_VOICES, inferVoiceForTone } from "./voices";

export const ATTRIBUTE_META: Record<
  string,
  { label: string; text: string; bar: string; btnBg: string; btnHover: string; hex: string }
> = {
  insight: {
    label: "INSIGHT",
    text: "text-[#5cb6d4]",
    bar: "bg-[#5cb6d4]",
    btnBg: "#2e6d84",
    btnHover: "#367f9a",
    hex: "#5cb6d4",
  },
  psyche: {
    label: "PSYCHE",
    text: "text-[#a578d6]",
    bar: "bg-[#a578d6]",
    btnBg: "#64438a",
    btnHover: "#754fa1",
    hex: "#a578d6",
  },
  resolve: {
    label: "RESOLVE",
    text: "text-[#d05147]",
    bar: "bg-[#d05147]",
    btnBg: "#923128",
    btnHover: "#ab3b30",
    hex: "#d05147",
  },
  clout: {
    label: "CLOUT",
    text: "text-[#d9a952]",
    bar: "bg-[#d9a952]",
    btnBg: "#8f6b29",
    btnHover: "#a87e32",
    hex: "#d9a952",
  },
};

export function inferCheckStat(
  tone: string,
  voices?: StoryVoice[]
): InnerVoiceStat {
  return inferVoiceForTone(
    tone,
    voices && voices.length > 0 ? voices : CLASSIC_DEFAULT_VOICES
  );
}
