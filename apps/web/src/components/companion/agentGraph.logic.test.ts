import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import {
  FINISHED_BUTTON_HEIGHT,
  FINISHED_BUTTON_Y,
  NODE_HEIGHT,
  NODE_WIDTH,
  agentActivity,
  agentWorkspaceRoot,
  type AgentGraph,
  buildAgentGraph,
  lastVisitedThread,
  resolveCompanionProject,
  togglePane,
  ungroupedKey,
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

const nodesOf = (graph: AgentGraph) => graph.lanes.flatMap((lane) => lane.nodes);
const edgesOf = (graph: AgentGraph) => graph.lanes.flatMap((lane) => lane.edges);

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

describe("the agent graph", () => {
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
    const byKey = new Map(nodesOf(graph).map((node) => [node.key, node]));
    const root = byKey.get("t:env-1:root")!;
    const sub = byKey.get("t:env-1:sub")!;
    expect(sub.depth).toBe(1);
    expect(sub.x).toBeGreaterThan(root.x);
    expect(
      edgesOf(graph)
        .map((edge) => [edge.kind, edge.live])
        .toSorted(),
    ).toEqual([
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
        child("mine", "elsewhere", "subagent", running),
        shell("unrelated", { projectId: "project-2" }),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    expect(
      nodesOf(graph)
        .map((node) => node.title)
        .toSorted(),
    ).toEqual(["elsewhere", "mine"]);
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
    const run = nodesOf(graph).find((node) => node.kind === "workflow")!;
    expect(run.title).toBe("Ship it");
    expect(run.activity).toBe("working");
    expect(edgesOf(graph).every((edge) => edge.from === run.key && edge.kind === "workflow")).toBe(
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
    const remote = nodesOf(graph).find((node) => node.kind === "remote")!;
    expect(remote.title).toBe("Boss thread");
    expect(edgesOf(graph)[0]!.kind).toBe("delegated");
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
        .lanes.map((lane) => lane.root.title)
        .toSorted();
    expect(titles("active")).toEqual(["busy", "old-parent"]);
    expect(titles("recent")).toEqual(["busy", "old-parent", "today"]);
    expect(titles("all")).toEqual(["busy", "old", "old-parent", "today"]);
  });

  it("survives a lineage cycle", () => {
    const graph = buildAgentGraph({
      shells: [child("a", "b", "fork"), child("b", "a", "fork")],
      projectId: null,
      scope: "all",
      now: NOW,
    });
    expect(nodesOf(graph)).toHaveLength(2);
  });
});

describe("settled threads", () => {
  const settled = { settledOverride: "settled", settledAt: "2026-12-17T11:30:00.000Z" };
  const titles = (shells: ReadonlyArray<EnvironmentThreadShell>) =>
    nodesOf(buildAgentGraph({ shells, projectId: "project-1", scope: "all", now: NOW }))
      .map((node) => node.title)
      .toSorted();

  it("clears a settled or archived thread with the subagents it started", () => {
    expect(
      titles([
        shell("done", settled),
        child("done-sub", "done", "subagent"),
        child("done-sub-sub", "done-sub", "subagent"),
        shell("archived", { archivedAt: "2026-12-17T11:30:00.000Z" }),
        shell("open"),
      ]),
    ).toEqual(["open"]);
  });

  it("keeps a settled thread while an agent it started still works", () => {
    expect(titles([shell("done", settled), child("busy", "done", "subagent", running)])).toEqual([
      "busy",
      "done",
    ]);
  });

  it("gives a fork of a settled thread a lane of its own", () => {
    const graph = buildAgentGraph({
      shells: [shell("done", settled), child("fork", "done", "fork")],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    expect(graph.lanes.map((lane) => lane.root.title)).toEqual(["fork"]);
    expect(graph.lanes[0]!.root).toMatchObject({ edgeKind: null, x: 0, y: 0 });
    expect(edgesOf(graph)).toEqual([]);
  });

  it("drops a thread from another project once what it started here is settled", () => {
    expect(
      titles([
        shell("elsewhere", { projectId: "project-2" }),
        child("here", "elsewhere", "fork", settled),
      ]),
    ).toEqual([]);
  });
});

describe("finished subagents", () => {
  const settled = { settledOverride: "settled", settledAt: "2026-12-17T11:30:00.000Z" };
  const laneOf = (
    agents: ReadonlyArray<EnvironmentThreadShell>,
    finishedShownIn: ReadonlyArray<string> = [],
  ) => {
    const { lanes } = buildAgentGraph({
      shells: [shell("open"), ...agents],
      projectId: "project-1",
      scope: "all",
      finishedShownIn: new Set(finishedShownIn),
      now: NOW,
    });
    expect(lanes).toHaveLength(1);
    return lanes[0]!;
  };
  const titles = (lane: AgentGraph["lanes"][number]) =>
    lane.nodes.map((node) => node.title).toSorted();

  it("only counts them until they are asked for", () => {
    const agents = [
      child("busy", "open", "subagent", running),
      child("done", "open", "subagent", settled),
      child("done-sub", "done", "subagent", settled),
      child("idle", "open", "subagent"),
    ];
    const hidden = laneOf(agents);
    expect(titles(hidden)).toEqual(["busy", "open"]);
    expect(hidden).toMatchObject({ agentCount: 2, finishedCount: 3, showsFinished: false });
    const shown = laneOf(agents, ["t:env-1:open"]);
    expect(titles(shown)).toEqual(["busy", "done", "done-sub", "idle", "open"]);
    expect(shown).toMatchObject({ agentCount: 5, finishedCount: 3, showsFinished: true });
  });

  it("leaves room under a lone thread for the button that opens them", () => {
    const lane = laneOf([child("done", "open", "subagent")]);
    expect(lane.nodes).toHaveLength(1);
    expect(lane.height).toBeGreaterThanOrEqual(FINISHED_BUTTON_Y + FINISHED_BUTTON_HEIGHT);
  });

  it("keeps one that still has something under way", () => {
    const agents = [
      child("parent", "open", "subagent", settled),
      child("busy", "parent", "subagent", running),
      child("counting", "open", "subagent", { runningSubagentCount: 1 }),
      child("parked", "open", "subagent", {
        pendingBackgroundTasks: [{ taskId: "t", kind: "command", awaited: true }],
      }),
    ];
    const lane = laneOf(agents);
    expect(titles(lane)).toEqual(["busy", "counting", "open", "parent", "parked"]);
    expect(lane.finishedCount).toBe(0);
  });

  it("keeps one that failed until it is settled", () => {
    const failed = { runtime: { status: "failed" } };
    const lane = laneOf([
      child("failed", "open", "subagent", failed),
      child("failed-before", "open", "subagent", { ...failed, ...settled }),
    ]);
    expect(titles(lane)).toEqual(["failed", "open"]);
    expect(lane.finishedCount).toBe(1);
  });

  it("keeps idle forks, and the subagent one came from", () => {
    const lane = laneOf([
      child("fork", "open", "fork"),
      child("sub", "open", "subagent"),
      child("sub-fork", "sub", "fork"),
    ]);
    expect(titles(lane)).toEqual(["fork", "open", "sub", "sub-fork"]);
    expect(lane.finishedCount).toBe(0);
  });
});

describe("thread groups", () => {
  const cart = { group: { id: "g-cart", name: "Cart" } };
  const auth = { group: { id: "g-auth", name: "Auth" } };
  const shells = [
    shell("cart-1", cart),
    child("cart-sub", "cart-1", "subagent", running),
    child("cart-sub-done", "cart-1", "subagent"),
    child("cart-fork", "cart-1", "fork", auth),
    shell("auth-1", auth),
    shell("loose"),
    shell("auth-done", { ...auth, settledOverride: "settled" }),
  ];
  const graphWithout = (hidden: ReadonlyArray<string>, threads = shells) =>
    buildAgentGraph({
      shells: threads,
      projectId: "project-1",
      scope: "all",
      hiddenGroups: new Set(hidden),
      now: NOW,
    });
  const titles = (graph: AgentGraph) =>
    nodesOf(graph)
      .map((node) => node.title)
      .toSorted();

  it("lists every group with its open agents, the ungrouped threads last", () => {
    expect(graphWithout(["g-cart"]).groups).toEqual([
      { key: "g-auth", name: "Auth", hidden: false, agentCount: 2, activity: "idle" },
      { key: "g-cart", name: "Cart", hidden: true, agentCount: 2, activity: "working" },
      {
        key: ungroupedKey("project-1"),
        name: null,
        hidden: false,
        agentCount: 1,
        activity: "idle",
      },
    ]);
  });

  it("hides a group with its subagents, but not a fork that is in another group", () => {
    const graph = graphWithout(["g-cart"]);
    expect(titles(graph)).toEqual(["auth-1", "cart-fork", "loose"]);
    expect(graph.counts.working).toBe(0);
    expect(titles(graphWithout(["g-auth"]))).toEqual(["cart-1", "cart-sub", "loose"]);
  });

  it("hides the threads in no group", () => {
    expect(titles(graphWithout([ungroupedKey("project-1")]))).toEqual([
      "auth-1",
      "cart-1",
      "cart-fork",
      "cart-sub",
    ]);
  });

  it("shows everything once no thread is in a group", () => {
    const graph = graphWithout([ungroupedKey("project-1")], [shell("loose")]);
    expect(graph.groups).toEqual([]);
    expect(titles(graph)).toEqual(["loose"]);
  });
});

describe("lanes", () => {
  it("gives each top-level thread its own lane, holding everything it started", () => {
    const graph = buildAgentGraph({
      shells: [
        shell("alpha"),
        child("alpha-sub", "alpha", "subagent", running),
        child("alpha-sub-sub", "alpha-sub", "subagent", { runtime: { status: "waiting" } }),
        shell("beta", { updatedAt: "2026-12-17T10:00:00.000Z" }),
      ],
      projectId: "project-1",
      scope: "all",
      now: NOW,
    });
    expect(
      graph.lanes.map((lane) => [lane.root.title, lane.nodes.length, lane.agentCount]),
    ).toEqual([
      ["alpha", 3, 3],
      ["beta", 1, 1],
    ]);
    expect(graph.lanes[0]!.counts.working).toBe(1);
    expect(graph.lanes[0]!.nodes.map((node) => node.edgeKind)).toEqual([
      null,
      "subagent",
      "subagent",
    ]);
  });

  it("keeps the thread on the top row and gives every agent a place of its own", () => {
    const graph = buildAgentGraph({
      shells: [
        shell("alpha"),
        child("one", "alpha", "subagent"),
        child("two", "alpha", "subagent"),
        child("two-a", "two", "subagent"),
        child("two-b", "two", "subagent"),
      ],
      projectId: "project-1",
      scope: "all",
      finishedShownIn: new Set(["t:env-1:alpha"]),
      now: NOW,
    });
    const lane = graph.lanes[0]!;
    expect([lane.root.x, lane.root.y]).toEqual([0, 0]);
    expect(new Set(lane.nodes.map((node) => `${node.x},${node.y}`)).size).toBe(lane.nodes.length);
    for (const node of lane.nodes) {
      expect(node.x + NODE_WIDTH).toBeLessThanOrEqual(lane.width);
      expect(node.y + NODE_HEIGHT).toBeLessThanOrEqual(lane.height);
    }
  });
});

describe("the companion's panels", () => {
  const all = { files: true, code: true, agents: true };

  it("shows only agents once the code is hidden, and brings the file tree back with it", () => {
    const agentsOnly = togglePane(all, "code");
    expect(agentsOnly).toEqual({ files: true, code: false, agents: true });
    expect(togglePane(agentsOnly, "code")).toEqual(all);
  });

  it("never hides both the code and the agents", () => {
    expect(togglePane({ ...all, code: false }, "agents")).toEqual({ ...all, agents: false });
    expect(togglePane({ ...all, agents: false }, "code")).toEqual({ ...all, code: false });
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

  it("follows the thread opened last, not one that worked in the background since", () => {
    const visited = (id: string, updatedAt: string, lastVisitedAt: string | null) =>
      shell(id, { updatedAt, lastVisitedAt });
    expect(
      lastVisitedThread([
        visited("a", "2026-12-17T11:00:00Z", "2026-12-17T08:00:00Z"),
        visited("b", "2026-12-17T07:00:00Z", "2026-12-17T09:00:00Z"),
        visited("background", "2026-12-17T11:59:00Z", null),
      ])?.id,
    ).toBe("b");
    expect(
      lastVisitedThread([
        visited("older", "2026-12-17T07:00:00Z", null),
        visited("newer", "2026-12-17T08:00:00Z", null),
      ])?.id,
    ).toBe("newer");
  });

  it("opens an agent's files in its worktree when it has one", () => {
    expect(agentWorkspaceRoot({ worktreePath: "/wt/a" }, "/repo")).toBe("/wt/a");
    expect(agentWorkspaceRoot({ worktreePath: null }, "/repo")).toBe("/repo");
    expect(agentWorkspaceRoot(null, "/repo")).toBe("/repo");
  });
});
