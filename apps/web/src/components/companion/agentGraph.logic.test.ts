import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { agentActivity, buildAgentGraph } from "./agentGraph.logic";

const NOW = Date.parse("2026-12-17T12:00:00.000Z");

function shell(
  id: string,
  overrides: Partial<Record<keyof EnvironmentThreadShell, unknown>> = {},
): EnvironmentThreadShell {
  return {
    environmentId: "env-1",
    id,
    projectId: "project-1",
    title: id,
    modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: id,
    },
    forkedFrom: null,
    delegatedFrom: null,
    workflowRun: null,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    updatedAt: "2026-12-17T11:00:00.000Z",
    ...overrides,
  } as unknown as EnvironmentThreadShell;
}

function child(id: string, parent: string, relationship: "subagent" | "fork" | null, extra = {}) {
  return shell(id, {
    lineage: { parentThreadId: parent, relationshipToParent: relationship, rootThreadId: parent },
    ...extra,
  });
}

const running = { runtime: { status: "running" } };

describe("agent activity", () => {
  it("puts a pending question ahead of a running turn", () => {
    expect(agentActivity(shell("a", { ...running, hasPendingUserInput: true }))).toBe("needs-you");
  });

  it("reads a running thread blocked on its children as waiting", () => {
    expect(agentActivity(shell("a", { ...running, blockedOnThreadWait: true }))).toBe("waiting");
  });

  it("reads a thread with no run as idle and a failed run as failed", () => {
    expect(agentActivity(shell("a"))).toBe("idle");
    expect(agentActivity(shell("a", { runtime: { status: "failed" } }))).toBe("failed");
  });
});

describe("the agent map", () => {
  it("draws subagents to the right of their parent with typed edges", () => {
    const graph = buildAgentGraph({
      shells: [
        shell("root"),
        child("sub", "root", "subagent", running),
        child("fork", "root", "fork"),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    const byKey = new Map(graph.nodes.map((node) => [node.key, node]));
    const root = byKey.get("t:env-1:root")!;
    const sub = byKey.get("t:env-1:sub")!;
    expect(sub.depth).toBe(1);
    expect(sub.x).toBeGreaterThan(root.x);
    expect(graph.edges.map((edge) => [edge.kind, edge.live]).toSorted()).toEqual([
      ["fork", false],
      ["subagent", true],
    ]);
    // The busy subagent sorts above its idle sibling.
    const fork = byKey.get("t:env-1:fork")!;
    expect(sub.y).toBeLessThan(fork.y);
    expect(graph.counts.working).toBe(1);
  });

  it("keeps an ancestor from another project so a subtree never floats alone", () => {
    const graph = buildAgentGraph({
      shells: [
        shell("elsewhere", { projectId: "project-2" }),
        child("mine", "elsewhere", "subagent"),
        shell("unrelated", { projectId: "project-2" }),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    expect(graph.nodes.map((node) => node.title).toSorted()).toEqual(["elsewhere", "mine"]);
  });

  it("groups workflow steps under one run node that is as busy as its busiest step", () => {
    const workflowRun = { environmentId: "env-1", runId: "run-1", workflow: "Ship it", step: "x" };
    const graph = buildAgentGraph({
      shells: [
        shell("step-a", { workflowRun: { ...workflowRun, step: "review" }, ...running }),
        shell("step-b", { workflowRun: { ...workflowRun, step: "test" } }),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    const run = graph.nodes.find((node) => node.kind === "workflow")!;
    expect(run.title).toBe("Ship it");
    expect(run.activity).toBe("working");
    expect(graph.edges.every((edge) => edge.from === run.key && edge.kind === "workflow")).toBe(
      true,
    );
    // Workflow nodes are not threads, so they stay out of the counts.
    expect(graph.counts.working + graph.counts.idle).toBe(2);
  });

  it("shows a placeholder for a delegating thread on an environment it cannot see", () => {
    const graph = buildAgentGraph({
      shells: [
        shell("task", {
          delegatedFrom: { environmentId: "env-9", threadId: "boss", title: "Boss thread" },
        }),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    const remote = graph.nodes.find((node) => node.kind === "remote")!;
    expect(remote.title).toBe("Boss thread");
    expect(graph.edges[0]!.kind).toBe("delegated");
  });

  it("scopes to active trees, then to the last day", () => {
    const shells = [
      shell("busy", running),
      shell("today", { updatedAt: "2026-12-17T09:00:00.000Z" }),
      shell("old", { updatedAt: "2026-12-01T09:00:00.000Z" }),
      shell("old-parent", { updatedAt: "2026-12-01T09:00:00.000Z" }),
      child("busy-child", "old-parent", "subagent", running),
    ];
    const titles = (scope: "active" | "recent" | "all") =>
      buildAgentGraph({ shells, projectId: null, scope, now: NOW })
        .nodes.filter((node) => node.depth === 0)
        .map((node) => node.title)
        .toSorted();
    expect(titles("active")).toEqual(["busy", "old-parent"]);
    expect(titles("recent")).toEqual(["busy", "old-parent", "today"]);
    expect(titles("all")).toEqual(["busy", "old", "old-parent", "today"]);
  });

  it("survives a lineage cycle", () => {
    const graph = buildAgentGraph({
      shells: [child("a", "b", "subagent"), child("b", "a", "subagent")],
      projectId: null,
      scope: "all",
      now: NOW,
    });
    expect(graph.nodes).toHaveLength(2);
  });
});
