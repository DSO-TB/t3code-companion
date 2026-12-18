import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import { turnChanges, turnHasChanges } from "@t3tools/client-runtime/state/thread-repositories";
import type { RunId } from "@t3tools/contracts";

export interface ChangedFile {
  /** From the repository's root, as the diff names it. */
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface TurnBreakdown {
  readonly runId: RunId;
  readonly turn: number;
  /** The first line of what the turn was asked to do; null when the history holds no prompt. */
  readonly prompt: string | null;
  readonly completedAt: string;
  readonly files: ReadonlyArray<ChangedFile>;
  readonly count: number;
  readonly additions: number;
  readonly deletions: number;
}

/** The parts of a thread's history a breakdown reads. */
export interface TurnHistoryItem {
  readonly item: {
    readonly type: string;
    readonly runId?: RunId | null | undefined;
    readonly text?: string | undefined;
  };
}

function firstLine(text: string): string | null {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed !== "") return trimmed;
  }
  return null;
}

/** An agent's turns that changed files, newest first, each with the prompt that started it. */
export function turnBreakdowns(
  summaries: ReadonlyArray<ThreadCheckpointSummary>,
  history: ReadonlyArray<TurnHistoryItem>,
): ReadonlyArray<TurnBreakdown> {
  const prompts = new Map<RunId, string>();
  for (const { item } of history) {
    if (item.type !== "user_message" || item.runId == null || prompts.has(item.runId)) continue;
    const prompt = firstLine(item.text ?? "");
    if (prompt !== null) prompts.set(item.runId, prompt);
  }
  return summaries
    .filter((summary) => turnHasChanges(summary))
    .toSorted((a, b) => b.checkpointTurnCount - a.checkpointTurnCount)
    .map((summary) => {
      const { totals } = turnChanges(summary);
      return {
        runId: summary.runId,
        turn: summary.checkpointTurnCount,
        prompt: prompts.get(summary.runId) ?? null,
        completedAt: summary.completedAt,
        files: summary.files,
        count: totals.count,
        additions: totals.additions,
        deletions: totals.deletions,
      };
    });
}

/** A path as a list shows it: the name first, then the folder it is in. */
export function splitPath(path: string): { readonly name: string; readonly folder: string } {
  const slash = path.lastIndexOf("/");
  return slash === -1
    ? { name: path, folder: "" }
    : { name: path.slice(slash + 1), folder: path.slice(0, slash) };
}
