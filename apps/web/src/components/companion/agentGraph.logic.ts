import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

/**
 * The Agent Map: every thread of a project as a node, joined to the thread that started it.
 * Each top-level thread and everything it started share one lane, so it is plain which agent
 * belongs to which thread. Pure functions only, so the layout can be tested without React.
 */

export type AgentActivity =
  /** Waiting on the user: an approval or a question. */
  | "needs-you"
  /** A provider turn is in flight. */
  | "working"
  /** Queued, waiting on a checkpoint, or blocked on a thread it delegated to. */
  | "waiting"
  | "failed"
  | "idle";

export type AgentEdgeKind = "subagent" | "fork" | "delegated" | "workflow" | "child";

export interface AgentNode {
  readonly key: string;
  readonly kind: "thread" | "workflow" | "remote";
  /** Empty when the source has none; the view supplies a label by kind. */
  readonly title: string;
  readonly activity: AgentActivity;
  /** Settled or archived: drawn dimmed. */
  readonly dormant: boolean;
  readonly shell: EnvironmentThreadShell | null;
  readonly subtitle: string | null;
  readonly runningSubagents: number;
  readonly updatedAt: string;
  /** How this node joined its parent; null for a lane's top-level node. */
  readonly edgeKind: AgentEdgeKind | null;
  /** The key of the top-level node whose lane this node is drawn in. */
  readonly laneKey: string;
  readonly depth: number;
  readonly x: number;
  readonly y: number;
}

export interface AgentEdge {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly kind: AgentEdgeKind;
  /** The child end is working, so the edge is drawn flowing. */
  readonly live: boolean;
}

/** A top-level thread and everything it started, nested as the outline shows them. */
export interface AgentTree {
  readonly node: AgentNode;
  readonly children: ReadonlyArray<AgentTree>;
}

/** The band a top-level thread's tree is drawn in. */
export interface AgentLane {
  readonly key: string;
  readonly root: AgentNode;
  /** Its lane's place in the map, counted from 1. */
  readonly index: number;
  readonly y: number;
  readonly height: number;
  /** Threads in the lane, the top-level one included. */
  readonly agentCount: number;
  readonly counts: Readonly<Record<AgentActivity, number>>;
}

export interface AgentGraph {
  readonly nodes: ReadonlyArray<AgentNode>;
  readonly edges: ReadonlyArray<AgentEdge>;
  readonly lanes: ReadonlyArray<AgentLane>;
  readonly trees: ReadonlyArray<AgentTree>;
  readonly width: number;
  readonly height: number;
  readonly counts: Readonly<Record<AgentActivity, number>>;
}

export type AgentGraphScope = "active" | "recent" | "all";

export const NODE_WIDTH = 232;
export const NODE_HEIGHT = 68;
export const LANE_HEADER_HEIGHT = 34;
const COLUMN_GAP = 72;
const ROW_GAP = 14;
const LANE_PADDING = 14;
const LANE_GAP = 12;
const PADDING = 24;
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

const WORKING_STATUSES = new Set(["preparing", "starting", "running"]);
const WAITING_STATUSES = new Set(["queued", "waiting"]);

export function threadNodeKey(shell: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return `t:${shell.environmentId}:${shell.id}`;
}

export function emptyActivityCounts(): Record<AgentActivity, number> {
  return { "needs-you": 0, working: 0, waiting: 0, failed: 0, idle: 0 };
}

export function agentActivity(
  shell: Pick<
    EnvironmentThreadShell,
    "hasPendingApprovals" | "hasPendingUserInput" | "runtime" | "blockedOnThreadWait"
  > & { readonly remoteWorking?: boolean | undefined },
): AgentActivity {
  if (shell.hasPendingApprovals || shell.hasPendingUserInput) return "needs-you";
  const status = shell.runtime?.status ?? null;
  if (status !== null && WORKING_STATUSES.has(status)) {
    return shell.blockedOnThreadWait === true ? "waiting" : "working";
  }
  if (shell.remoteWorking === true) return "working";
  if (status !== null && WAITING_STATUSES.has(status)) return "waiting";
  if (status === "failed") return "failed";
  return "idle";
}

function isDormant(shell: EnvironmentThreadShell): boolean {
  if (shell.archivedAt !== null) return true;
  if (shell.settledOverride === "active") return false;
  return shell.settledOverride === "settled" || shell.settledAt !== null;
}

/** The thread that started this one, as the sidebar reads it: a run fork names its source. */
function parentLink(
  shell: EnvironmentThreadShell,
): { readonly parentKey: string; readonly kind: AgentEdgeKind } | null {
  if (shell.forkedFrom?.type === "run") {
    return {
      parentKey: threadNodeKey({
        environmentId: shell.environmentId,
        id: shell.forkedFrom.threadId,
      }),
      kind: "fork",
    };
  }
  if (shell.lineage.parentThreadId !== null) {
    return {
      parentKey: threadNodeKey({
        environmentId: shell.environmentId,
        id: shell.lineage.parentThreadId,
      }),
      kind: shell.lineage.relationshipToParent ?? "child",
    };
  }
  if (shell.delegatedFrom != null) {
    return {
      parentKey: threadNodeKey({
        environmentId: shell.delegatedFrom.environmentId,
        id: shell.delegatedFrom.threadId,
      }),
      kind: "delegated",
    };
  }
  if (shell.workflowRun != null) {
    return {
      parentKey: `w:${shell.workflowRun.environmentId}:${shell.workflowRun.runId}`,
      kind: "workflow",
    };
  }
  return null;
}

function describeShell(shell: EnvironmentThreadShell): string | null {
  const parts: string[] = [];
  if (shell.workflowRun != null) parts.push(shell.workflowRun.step);
  if (shell.modelSelection?.model) parts.push(shell.modelSelection.model);
  if (shell.branch) parts.push(shell.branch);
  return parts.length === 0 ? null : parts.join(" · ");
}

const ACTIVITY_RANK: Record<AgentActivity, number> = {
  "needs-you": 0,
  working: 1,
  waiting: 2,
  failed: 3,
  idle: 4,
};

interface Draft {
  key: string;
  kind: AgentNode["kind"];
  title: string;
  activity: AgentActivity;
  dormant: boolean;
  shell: EnvironmentThreadShell | null;
  subtitle: string | null;
  runningSubagents: number;
  updatedAt: string;
  parentKey: string | null;
  edgeKind: AgentEdgeKind;
  children: Draft[];
  /** Best activity rank in this subtree, so busy trees sort first. */
  subtreeRank: number;
  /** Newest update in this subtree. */
  subtreeUpdatedAt: string;
}

function compareDrafts(a: Draft, b: Draft): number {
  if (a.subtreeRank !== b.subtreeRank) return a.subtreeRank - b.subtreeRank;
  return b.subtreeUpdatedAt.localeCompare(a.subtreeUpdatedAt);
}

function placeholderDraft(key: string, kind: "workflow" | "remote", title: string, at: string) {
  return {
    key,
    kind,
    title,
    activity: "idle",
    dormant: false,
    shell: null,
    subtitle: null,
    runningSubagents: 0,
    updatedAt: at,
    parentKey: null,
    edgeKind: "child",
    children: [],
    subtreeRank: ACTIVITY_RANK.idle,
    subtreeUpdatedAt: at,
  } satisfies Draft;
}

export function buildAgentGraph(input: {
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  /** Threads outside the project are kept only when a project thread descends from them. */
  readonly projectId: string | null;
  readonly scope: AgentGraphScope;
  readonly now: number;
}): AgentGraph {
  const drafts = new Map<string, Draft>();
  const all = new Map<string, EnvironmentThreadShell>();
  for (const shell of input.shells) all.set(threadNodeKey(shell), shell);

  const makeThreadDraft = (shell: EnvironmentThreadShell): Draft => {
    const link = parentLink(shell);
    const activity = agentActivity(shell);
    return {
      key: threadNodeKey(shell),
      kind: "thread",
      title: shell.title.trim(),
      activity,
      dormant: isDormant(shell),
      shell,
      subtitle: describeShell(shell),
      runningSubagents: shell.runningSubagentCount ?? 0,
      updatedAt: shell.updatedAt,
      parentKey: link?.parentKey ?? null,
      edgeKind: link?.kind ?? "child",
      children: [],
      subtreeRank: ACTIVITY_RANK[activity],
      subtreeUpdatedAt: shell.updatedAt,
    };
  };

  for (const shell of input.shells) {
    if (input.projectId !== null && shell.projectId !== input.projectId) continue;
    drafts.set(threadNodeKey(shell), makeThreadDraft(shell));
  }

  // Pull in every ancestor so a subtree never floats without the thread that started it.
  const pending = [...drafts.values()];
  while (pending.length > 0) {
    const draft = pending.pop()!;
    const parentKey = draft.parentKey;
    if (parentKey === null || drafts.has(parentKey)) continue;
    const parentShell = all.get(parentKey);
    const parent =
      parentShell !== undefined
        ? makeThreadDraft(parentShell)
        : parentKey.startsWith("w:")
          ? placeholderDraft(
              parentKey,
              "workflow",
              draft.shell?.workflowRun?.workflow ?? "",
              draft.updatedAt,
            )
          : placeholderDraft(
              parentKey,
              "remote",
              draft.shell?.delegatedFrom?.title.trim() ?? "",
              draft.updatedAt,
            );
    drafts.set(parentKey, parent);
    pending.push(parent);
  }

  // Link children. A cycle (which lineage should never form) is broken by treating the node as a root.
  const roots: Draft[] = [];
  for (const draft of drafts.values()) {
    const parent = draft.parentKey === null ? undefined : drafts.get(draft.parentKey);
    if (parent === undefined || createsCycle(draft, parent, drafts)) {
      draft.parentKey = null;
      roots.push(draft);
    } else {
      parent.children.push(draft);
    }
  }

  const finish = (draft: Draft): void => {
    for (const child of draft.children) {
      finish(child);
      draft.subtreeRank = Math.min(draft.subtreeRank, child.subtreeRank);
      if (child.subtreeUpdatedAt > draft.subtreeUpdatedAt) {
        draft.subtreeUpdatedAt = child.subtreeUpdatedAt;
      }
    }
    // A workflow node is as busy as its busiest step.
    if (draft.kind === "workflow" && draft.children.length > 0) {
      draft.activity = draft.children.reduce<AgentActivity>(
        (best, child) =>
          ACTIVITY_RANK[child.activity] < ACTIVITY_RANK[best] ? child.activity : best,
        "idle",
      );
      draft.dormant = draft.children.every((child) => child.dormant);
    }
    draft.children.sort(compareDrafts);
  };
  for (const root of roots) finish(root);
  roots.sort(compareDrafts);

  const shownRoots = roots.filter((root) => {
    if (input.scope === "all") return true;
    if (root.subtreeRank <= ACTIVITY_RANK.waiting) return true;
    if (input.scope === "active") return false;
    const updated = Date.parse(root.subtreeUpdatedAt);
    return Number.isFinite(updated) && input.now - updated <= RECENT_WINDOW_MS;
  });

  // Tidy tree in each lane, left to right: depth sets the column, leaves take the next free row.
  const nodes: AgentNode[] = [];
  const edges: AgentEdge[] = [];
  const lanes: AgentLane[] = [];
  const trees: AgentTree[] = [];
  const counts = emptyActivityCounts();
  let cursorY = PADDING;
  let maxDepth = 0;

  const place = (
    draft: Draft,
    depth: number,
    laneKey: string,
    laneCounts: Record<AgentActivity, number>,
    edgeKind: AgentEdgeKind | null,
  ): AgentTree => {
    maxDepth = Math.max(maxDepth, depth);
    let y: number;
    const children: AgentTree[] = [];
    if (draft.children.length === 0) {
      y = cursorY;
      cursorY += NODE_HEIGHT + ROW_GAP;
    } else {
      for (const child of draft.children) {
        children.push(place(child, depth + 1, laneKey, laneCounts, child.edgeKind));
      }
      y = (children[0]!.node.y + children[children.length - 1]!.node.y) / 2;
    }
    if (draft.kind === "thread") {
      counts[draft.activity] += 1;
      laneCounts[draft.activity] += 1;
    }
    const node: AgentNode = {
      key: draft.key,
      kind: draft.kind,
      title: draft.title,
      activity: draft.activity,
      dormant: draft.dormant,
      shell: draft.shell,
      subtitle: draft.subtitle,
      runningSubagents: draft.runningSubagents,
      updatedAt: draft.updatedAt,
      edgeKind,
      laneKey,
      depth,
      x: PADDING + LANE_PADDING + depth * (NODE_WIDTH + COLUMN_GAP),
      y,
    };
    nodes.push(node);
    for (const child of draft.children) {
      edges.push({
        key: `${draft.key}->${child.key}`,
        from: draft.key,
        to: child.key,
        kind: child.edgeKind,
        live: child.activity === "working",
      });
    }
    return { node, children };
  };

  for (const root of shownRoots) {
    const laneTop = cursorY;
    const laneCounts = emptyActivityCounts();
    cursorY += LANE_HEADER_HEIGHT;
    const tree = place(root, 0, root.key, laneCounts, null);
    const laneBottom = cursorY - ROW_GAP + LANE_PADDING;
    trees.push(tree);
    lanes.push({
      key: root.key,
      root: tree.node,
      index: lanes.length + 1,
      y: laneTop,
      height: laneBottom - laneTop,
      agentCount: Object.values(laneCounts).reduce((sum, count) => sum + count, 0),
      counts: laneCounts,
    });
    cursorY = laneBottom + LANE_GAP;
  }

  return {
    nodes,
    edges,
    lanes,
    trees,
    width: PADDING * 2 + LANE_PADDING * 2 + (maxDepth + 1) * NODE_WIDTH + maxDepth * COLUMN_GAP,
    height: lanes.length === 0 ? 0 : cursorY - LANE_GAP + PADDING,
    counts,
  };
}

function createsCycle(draft: Draft, parent: Draft, drafts: ReadonlyMap<string, Draft>): boolean {
  const seen = new Set<string>([draft.key]);
  let current: Draft | undefined = parent;
  while (current !== undefined) {
    if (seen.has(current.key)) return true;
    seen.add(current.key);
    current = current.parentKey === null ? undefined : drafts.get(current.parentKey);
  }
  return false;
}

/** Lane bounds as drawn: inset from the canvas edges. */
export function laneRect(graph: Pick<AgentGraph, "width">, lane: Pick<AgentLane, "y" | "height">) {
  return { x: PADDING, y: lane.y, width: graph.width - PADDING * 2, height: lane.height };
}

/** A cubic path from the right edge of one node to the left edge of another. */
export function edgePath(from: Pick<AgentNode, "x" | "y">, to: Pick<AgentNode, "x" | "y">) {
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_HEIGHT / 2;
  const bend = Math.max(24, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

/** The working directory an agent's files live in: its worktree, else its project's root. */
export function agentWorkspaceRoot(
  shell: Pick<EnvironmentThreadShell, "worktreePath"> | null,
  projectWorkspaceRoot: string | null,
): string | null {
  return shell?.worktreePath ?? projectWorkspaceRoot;
}

/**
 * The project the companion shows: the user's pick while the main window stays on the project it
 * showed when they picked; otherwise the main window's project; then the project they visited last.
 */
export function resolveCompanionProject(input: {
  readonly pick: { readonly projectId: string; readonly mainProjectId: string | null } | null;
  readonly mainProjectId: string | null;
  readonly lastVisitedProjectId: string | null;
  readonly availableProjectIds: ReadonlyArray<string>;
}): string | null {
  const available = new Set(input.availableProjectIds);
  const pick = input.pick;
  if (
    pick !== null &&
    pick.mainProjectId === input.mainProjectId &&
    available.has(pick.projectId)
  ) {
    return pick.projectId;
  }
  for (const candidate of [input.mainProjectId, input.lastVisitedProjectId, pick?.projectId]) {
    if (candidate != null && available.has(candidate)) return candidate;
  }
  return input.availableProjectIds[0] ?? null;
}

/** The project whose thread the user visited last, by the server's visited watermark. */
export function lastVisitedProjectId(
  shells: ReadonlyArray<
    Pick<EnvironmentThreadShell, "projectId" | "archivedAt" | "updatedAt" | "lastVisitedAt">
  >,
): string | null {
  let best: { readonly projectId: string; readonly at: string } | null = null;
  for (const shell of shells) {
    if (shell.archivedAt !== null) continue;
    const at = shell.lastVisitedAt ?? shell.updatedAt;
    if (best === null || at > best.at) best = { projectId: shell.projectId, at };
  }
  return best?.projectId ?? null;
}
