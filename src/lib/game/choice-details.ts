import type { DecisionRow } from "./checks";
import type { CheckDifficultyLabel, Story } from "./types";

const cream = { face: "#e3d8c3", ink: "#231e19", edge: "#bbaa8a", well: "#26221b" };
const amber = { face: "#d5a354", ink: "#25180d", edge: "#d7ab69", well: "#372614" };
const red = { face: "#79291f", ink: "#ffe0d1", edge: "#c56550", well: "#321413" };

// The same scale applies to the badge and the dice, regardless of retry rules.
export const difficultyColors: Record<CheckDifficultyLabel, typeof cream> = {
  Easy: cream,
  Medium: amber,
  Challenging: red,
  Hard: red,
};

export function getChoiceBadge(story: Story, row: DecisionRow, checksEnabled: boolean) {
  const { gate } = row;
  if (!gate?.allowed || !checksEnabled) return null;
  if (gate.isRevisit) {
    const saved = gate.committedChildId ? story.nodes[gate.committedChildId]?.checkResult : undefined;
    if (!saved) return null;
    return {
      stat: saved.stat,
      difficulty: saved.difficultyLabel,
      odds: saved.oddsPercent,
      outcome: saved.passed ? "Passed" : "Failed",
    };
  }
  const current = gate.presentation;
  if (!current?.check || current.oddsPercent === null) return null;
  return {
    stat: current.check.stat,
    difficulty: current.check.difficultyLabel,
    odds: current.oddsPercent,
    outcome: null,
  };
}
