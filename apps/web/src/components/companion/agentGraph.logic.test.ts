import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import {
  agentActivity,
  agentWorkspaceRoot,
  buildAgentGraph,
  lastVisitedProjectId,
  resolveCompanionProject,
} from "./agentGraph.logic";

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

describe("lanes", () => {
  it("gives each top-level thread its own lane, holding everything it started", () => {
    const graph = buildAgentGraph({
      shells: [
        shell("alpha"),
        child("alpha-sub", "alpha", "subagent", running),
        child("alpha-sub-sub", "alpha-sub", "subagent"),
        shell("beta", { updatedAt: "2026-12-17T10:00:00.000Z" }),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    expect(graph.lanes.map((lane) => [lane.root.title, lane.index, lane.agentCount])).toEqual([
      ["alpha", 1, 3],
      ["beta", 2, 1],
    ]);
    expect(graph.lanes[0]!.counts.working).toBe(1);
    // Lanes stack without overlapping, and every node sits inside its own lane.
    const [first, second] = graph.lanes;
    expect(first!.y + first!.height).toBeLessThan(second!.y);
    for (const node of graph.nodes) {
      const lane = graph.lanes.find((candidate) => candidate.key === node.laneKey)!;
      expect(node.y).toBeGreaterThan(lane.y);
      expect(node.y).toBeLessThan(lane.y + lane.height);
    }
  });

  it("nests the outline the same way, recording how each agent joined", () => {
    const graph = buildAgentGraph({
      shells: [
        shell("alpha"),
        child("alpha-sub", "alpha", "subagent"),
        child("alpha-fork", "alpha", "fork"),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    expect(graph.trees).toHaveLength(1);
    const [tree] = graph.trees;
    expect(tree!.node.edgeKind).toBeNull();
    expect(tree!.children.map((entry) => entry.node.edgeKind).toSorted()).toEqual([
      "fork",
      "subagent",
    ]);
  });
});

describe("the companion's project", () => {
  const available = ["p1", "p2", "p3"];

  it("follows the main window", () => {
    expect(
      resolveCompanionProject({
        pick: null,
        mainProjectId: "p2",
        lastVisitedProjectId: "p1",
        availableProjectIds: available,
      }),
    ).toBe("p2");
  });

  it("keeps the user's pick until the main window moves to another project", () => {
    const pick = { projectId: "p3", mainProjectId: "p2" };
    expect(
      resolveCompanionProject({
        pick,
        mainProjectId: "p2",
        lastVisitedProjectId: null,
        availableProjectIds: available,
      }),
    ).toBe("p3");
    expect(
      resolveCompanionProject({
        pick,
        mainProjectId: "p1",
        lastVisitedProjectId: null,
        availableProjectIds: available,
      }),
    ).toBe("p1");
  });

  it("falls back to the project visited last, then to the first project", () => {
    expect(
      resolveCompanionProject({
        pick: null,
        mainProjectId: null,
        lastVisitedProjectId: "p3",
        availableProjectIds: available,
      }),
    ).toBe("p3");
    expect(
      resolveCompanionProject({
        pick: null,
        mainProjectId: "gone",
        lastVisitedProjectId: null,
        availableProjectIds: available,
      }),
    ).toBe("p1");
  });

  it("reads the last visited project from the visited watermark", () => {
    expect(
      lastVisitedProjectId([
        {
          projectId: "p1",
          archivedAt: null,
          updatedAt: "2026-12-17T11:00:00Z",
          lastVisitedAt: "2026-12-17T08:00:00Z",
        },
        {
          projectId: "p2",
          archivedAt: null,
          updatedAt: "2026-12-17T07:00:00Z",
          lastVisitedAt: "2026-12-17T09:00:00Z",
        },
      ] as unknown as Parameters<typeof lastVisitedProjectId>[0]),
    ).toBe("p2");
  });

  it("opens an agent's files in its worktree when it has one", () => {
    expect(agentWorkspaceRoot({ worktreePath: "/wt/a" }, "/repo")).toBe("/wt/a");
    expect(agentWorkspaceRoot({ worktreePath: null }, "/repo")).toBe("/repo");
    expect(agentWorkspaceRoot(null, "/repo")).toBe("/repo");
  });
});
