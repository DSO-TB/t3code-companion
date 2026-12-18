import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

/**
 * The Agent Map: every thread of a project as a node, joined to the thread that started it.
 * Pure functions only, so the layout can be tested without React or a connection.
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

export interface AgentGraph {
  readonly nodes: ReadonlyArray<AgentNode>;
  readonly edges: ReadonlyArray<AgentEdge>;
  readonly width: number;
  readonly height: number;
  readonly counts: Readonly<Record<AgentActivity, number>>;
}

export type AgentGraphScope = "active" | "recent" | "all";

export const NODE_WIDTH = 232;
export const NODE_HEIGHT = 68;
const COLUMN_GAP = 72;
const ROW_GAP = 14;
const TREE_GAP = 28;
const PADDING = 32;
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

const WORKING_STATUSES = new Set(["preparing", "starting", "running"]);
const WAITING_STATUSES = new Set(["queued", "waiting"]);

export function threadNodeKey(shell: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return `t:${shell.environmentId}:${shell.id}`;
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
    let parent: Draft;
    if (parentShell !== undefined) {
      parent = makeThreadDraft(parentShell);
    } else if (parentKey.startsWith("w:")) {
      const origin = draft.shell?.workflowRun;
      parent = {
        key: parentKey,
        kind: "workflow",
        title: origin?.workflow ?? "",
        activity: "idle",
        dormant: false,
        shell: null,
        subtitle: null,
        runningSubagents: 0,
        updatedAt: draft.updatedAt,
        parentKey: null,
        edgeKind: "child",
        children: [],
        subtreeRank: ACTIVITY_RANK.idle,
        subtreeUpdatedAt: draft.updatedAt,
      };
    } else {
      const from = draft.shell?.delegatedFrom;
      parent = {
        key: parentKey,
        kind: "remote",
        title: from?.title.trim() ?? "",
        activity: "idle",
        dormant: false,
        shell: null,
        subtitle: null,
        runningSubagents: 0,
        updatedAt: draft.updatedAt,
        parentKey: null,
        edgeKind: "child",
        children: [],
        subtreeRank: ACTIVITY_RANK.idle,
        subtreeUpdatedAt: draft.updatedAt,
      };
    }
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

  // Tidy tree, left to right: depth sets the column, leaves take the next free row.
  const nodes: AgentNode[] = [];
  const edges: AgentEdge[] = [];
  const counts: Record<AgentActivity, number> = {
    "needs-you": 0,
    working: 0,
    waiting: 0,
    failed: 0,
    idle: 0,
  };
  let cursorY = PADDING;
  let maxDepth = 0;

  const place = (draft: Draft, depth: number): number => {
    maxDepth = Math.max(maxDepth, depth);
    let y: number;
    if (draft.children.length === 0) {
      y = cursorY;
      cursorY += NODE_HEIGHT + ROW_GAP;
    } else {
      const childYs = draft.children.map((child) => place(child, depth + 1));
      y = (childYs[0]! + childYs[childYs.length - 1]!) / 2;
    }
    if (draft.kind === "thread") counts[draft.activity] += 1;
    nodes.push({
      key: draft.key,
      kind: draft.kind,
      title: draft.title,
      activity: draft.activity,
      dormant: draft.dormant,
      shell: draft.shell,
      subtitle: draft.subtitle,
      runningSubagents: draft.runningSubagents,
      updatedAt: draft.updatedAt,
      depth,
      x: PADDING + depth * (NODE_WIDTH + COLUMN_GAP),
      y,
    });
    for (const child of draft.children) {
      edges.push({
        key: `${draft.key}->${child.key}`,
        from: draft.key,
        to: child.key,
        kind: child.edgeKind,
        live: child.activity === "working",
      });
    }
    return y;
  };

  for (const root of shownRoots) {
    place(root, 0);
    cursorY += TREE_GAP - ROW_GAP;
  }

  return {
    nodes,
    edges,
    width: PADDING * 2 + (maxDepth + 1) * NODE_WIDTH + maxDepth * COLUMN_GAP,
    height: shownRoots.length === 0 ? 0 : cursorY - TREE_GAP + ROW_GAP + PADDING,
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

/** A cubic path from the right edge of one node to the left edge of another. */
export function edgePath(from: Pick<AgentNode, "x" | "y">, to: Pick<AgentNode, "x" | "y">) {
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_HEIGHT / 2;
  const bend = Math.max(24, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}
