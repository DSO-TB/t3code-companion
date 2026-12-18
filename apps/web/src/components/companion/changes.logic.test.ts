import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { splitPath, turnBreakdowns } from "./changes.logic";

const run = (id: string) => id as RunId;

function summary(id: string, turn: number, files: ReadonlyArray<string>) {
  return {
    runId: run(id),
    checkpointTurnCount: turn,
    status: "ready",
    files: files.map((path) => ({ path, kind: "modified", additions: 3, deletions: 1 })),
    completedAt: "2026-12-17T11:00:00.000Z",
  } as unknown as ThreadCheckpointSummary;
}

describe("the breakdown of an agent's changes", () => {
  it("lists the turns that changed files, newest first, with their totals", () => {
    const turns = turnBreakdowns(
      [summary("one", 1, ["a.ts"]), summary("two", 2, []), summary("three", 3, ["a.ts", "b.ts"])],
      [],
    );
    expect(turns.map((turn) => [turn.turn, turn.count, turn.additions, turn.deletions])).toEqual([
      [3, 2, 6, 2],
      [1, 1, 3, 1],
    ]);
  });

  it("names each turn by the first line of the prompt that started it", () => {
    const message = (id: string, text: string) => ({
      item: { type: "user_message", runId: run(id), text },
    });
    const [second, first] = turnBreakdowns(
      [summary("one", 1, ["a.ts"]), summary("two", 2, ["a.ts"])],
      [message("one", "\n  Fix the cart\nand the totals"), message("one", "also the footer")],
    );
    expect(first!.prompt).toBe("Fix the cart");
    expect(second!.prompt).toBeNull();
  });

  it("splits a path into its name and folder", () => {
    expect(splitPath("src/cart/total.ts")).toEqual({ name: "total.ts", folder: "src/cart" });
    expect(splitPath("README.md")).toEqual({ name: "README.md", folder: "" });
  });
});
