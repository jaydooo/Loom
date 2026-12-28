import type { InnerVoiceStat } from "./types";

export const ATTRIBUTE_META: Record<
  InnerVoiceStat,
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

export function inferCheckStat(tone: string): InnerVoiceStat {
  const lower = tone.toLowerCase();
  if (lower.includes("insight") || lower.includes("analytical")) return "insight";
  if (lower.includes("psyche") || lower.includes("social") || lower.includes("empathy")) {
    return "psyche";
  }
  if (lower.includes("clout") || lower.includes("deceptive") || lower.includes("motor")) {
    return "clout";
  }
  return "resolve";
}
