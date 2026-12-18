import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isListedThreadLineage } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

/**
 * A project's agents, grouped by the top-level thread that started them. Each top-level thread is
 * one lane with a small tree of its own, so it is plain which agent belongs to which thread. Pure
 * functions only, so the layout can be tested without React.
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
  /** Settled or archived, and kept only because it or an agent it started is still busy. */
  readonly dormant: boolean;
  readonly shell: EnvironmentThreadShell | null;
  readonly subtitle: string | null;
  readonly runningSubagents: number;
  readonly updatedAt: string;
  /** How this node joined its parent; null for a lane's top-level node. */
  readonly edgeKind: AgentEdgeKind | null;
  readonly depth: number;
  /** Position inside its lane. */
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

/** A top-level thread and everything it started, laid out left to right from its own corner. */
export interface AgentLane {
  readonly key: string;
  readonly root: AgentNode;
  /** Parents before their children. */
  readonly nodes: ReadonlyArray<AgentNode>;
  readonly edges: ReadonlyArray<AgentEdge>;
  readonly width: number;
  readonly height: number;
  /** Threads drawn in the lane, the top-level one included. */
  readonly agentCount: number;
  /** Its subagents that are done, whether or not they are drawn. */
  readonly finishedCount: number;
  readonly showsFinished: boolean;
  readonly counts: Readonly<Record<AgentActivity, number>>;
}

/** One of T3's thread groups, or the threads that are in none. */
export interface AgentGroup {
  /** The group's id, or `ungroupedKey` for the threads in none. */
  readonly key: string;
  /** Null for the threads in no group. */
  readonly name: string | null;
  readonly hidden: boolean;
  /** Its threads that are not settled, and the subagents they started that are not done. */
  readonly agentCount: number;
  /** The most pressing activity of those agents. */
  readonly activity: AgentActivity;
}

export interface AgentGraph {
  readonly lanes: ReadonlyArray<AgentLane>;
  /** Every group in the project, hidden ones too; empty when no thread is in a group. */
  readonly groups: ReadonlyArray<AgentGroup>;
  readonly counts: Readonly<Record<AgentActivity, number>>;
}

export type AgentGraphScope = "active" | "recent" | "all";

export const NODE_WIDTH = 256;
export const NODE_HEIGHT = 48;
export const COLUMN_GAP = 40;
const ROW_GAP = 8;
/** The button for a thread's finished subagents: under its card, where the tree leaves space. */
export const FINISHED_BUTTON_Y = NODE_HEIGHT + 4;
export const FINISHED_BUTTON_HEIGHT = 24;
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

/** Settled as the sidebar reads it, or archived. */
function isDormant(shell: EnvironmentThreadShell): boolean {
  return shell.archivedAt !== null || shell.settledOverride === "settled";
}

/** Names a project's threads that are in no group. A group's id never holds a colon. */
export function ungroupedKey(projectId: string | null): string {
  return `ungrouped:${projectId ?? ""}`;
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
  /** Not one of the project's own threads: kept for what it started there. */
  foreign: boolean;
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
    foreign: true,
    children: [],
    subtreeRank: ACTIVITY_RANK.idle,
    subtreeUpdatedAt: at,
  } satisfies Draft;
}

/** Subagents and the like have no row in the sidebar: they are settled and grouped with their thread. */
function followsParent(draft: Draft, parent: Draft | null): boolean {
  return (
    parent?.kind === "thread" &&
    draft.shell !== null &&
    draft.edgeKind !== "fork" &&
    !isListedThreadLineage(draft.shell.lineage)
  );
}

/** A thread and the agents that follow it. */
function familyOf(draft: Draft): Draft[] {
  return [
    draft,
    ...draft.children.filter((child) => followsParent(child, draft)).flatMap(familyOf),
  ];
}

function familyActivity(family: ReadonlyArray<Draft>): AgentActivity {
  return family.reduce<AgentActivity>(
    (best, { activity }) => (ACTIVITY_RANK[activity] < ACTIVITY_RANK[best] ? activity : best),
    "idle",
  );
}

/** Settled or archived with nothing left running or waiting on the user. */
function isCleared(draft: Draft): boolean {
  return draft.dormant && ACTIVITY_RANK[familyActivity(familyOf(draft))] > ACTIVITY_RANK.waiting;
}

/**
 * Drops the threads `shows` turns down, with the agents that follow them. A fork or a delegated
 * thread that stays when the thread it came from goes is a top-level thread of its own.
 */
function keepShown(roots: ReadonlyArray<Draft>, shows: (draft: Draft) => boolean): Draft[] {
  const kept: Draft[] = [];
  const visit = (draft: Draft, parent: Draft | null, parentShown: boolean): boolean => {
    let shown = followsParent(draft, parent) ? parentShown : draft.shell === null || shows(draft);
    const children = draft.children.filter((child) => visit(child, draft, shown));
    // A thread from elsewhere is here only for what it started in this project.
    if (draft.foreign && children.length === 0) shown = false;
    if (shown) draft.children = children;
    if (shown && !(parent !== null && parentShown)) kept.push(draft);
    return shown && parent !== null && parentShown;
  };
  for (const root of roots) visit(root, null, false);
  return kept;
}

/**
 * A subagent with nothing left to do, nor has anything it started. One that failed counts once it
 * is settled; one that a fork came from stays, so the fork keeps its place.
 */
function isFinished(draft: Draft): boolean {
  return (
    draft.edgeKind === "subagent" &&
    draft.parentKey !== null &&
    draft.shell !== null &&
    (draft.activity === "idle" || (draft.activity === "failed" && draft.dormant)) &&
    draft.runningSubagents === 0 &&
    // It reads as idle while it waits on work it left running.
    !backgroundWorkHoldsCompletion(draft.shell.pendingBackgroundTasks ?? []) &&
    draft.children.every(isFinished)
  );
}

function collectGroups(
  drafts: Iterable<Draft>,
  parentOf: (draft: Draft) => Draft | null,
  hidden: ReadonlySet<string>,
  projectId: string | null,
): AgentGroup[] {
  const families = new Map<string, { name: string | null; agents: Draft[] }>();
  for (const draft of drafts) {
    if (draft.shell === null || draft.foreign || followsParent(draft, parentOf(draft))) continue;
    if (isCleared(draft)) continue;
    const key = draft.shell.group?.id ?? ungroupedKey(projectId);
    const entry = families.get(key) ?? { name: draft.shell.group?.name ?? null, agents: [] };
    entry.agents.push(...familyOf(draft).filter((agent) => !isFinished(agent)));
    families.set(key, entry);
  }
  const groups = [...families].map(([key, { name, agents }]) => ({
    key,
    name,
    hidden: hidden.has(key),
    agentCount: agents.length,
    activity: familyActivity(agents),
  }));
  if (groups.every((group) => group.name === null)) return [];
  // By name, with the threads in no group last.
  return groups.toSorted((a, b) => {
    if (a.name === null || b.name === null) return a.name === null ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * The project's agents that are not settled. Settling a thread clears it and its subagents, unless
 * one of them is still at work or needs the user. The finished subagents of an open thread are
 * only counted, until the user asks to see them.
 */
export function buildAgentGraph(input: {
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  /** Threads outside the project are kept only when a project thread descends from them. */
  readonly projectId: string | null;
  readonly scope: AgentGraphScope;
  /** Keys of the groups not to show. Ignored in a project where no thread is in a group. */
  readonly hiddenGroups?: ReadonlySet<string>;
  /** Keys of the lanes whose finished subagents are drawn too. */
  readonly finishedShownIn?: ReadonlySet<string>;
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
      foreign: input.projectId !== null && shell.projectId !== input.projectId,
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
  const groups = collectGroups(
    drafts.values(),
    (draft) => (draft.parentKey === null ? null : (drafts.get(draft.parentKey) ?? null)),
    input.hiddenGroups ?? new Set(),
    input.projectId,
  );
  const hiddenKeys = new Set(groups.filter((group) => group.hidden).map((group) => group.key));
  const keptRoots = keepShown(
    roots,
    (draft) =>
      !isCleared(draft) && !hiddenKeys.has(draft.shell?.group?.id ?? ungroupedKey(input.projectId)),
  );
  for (const root of keptRoots) finish(root);
  keptRoots.sort(compareDrafts);

  const shownRoots = keptRoots.filter((root) => {
    if (input.scope === "all") return true;
    if (root.subtreeRank <= ACTIVITY_RANK.waiting) return true;
    if (input.scope === "active") return false;
    const updated = Date.parse(root.subtreeUpdatedAt);
    return Number.isFinite(updated) && input.now - updated <= RECENT_WINDOW_MS;
  });

  const counts = emptyActivityCounts();
  const lanes = shownRoots.map((root) =>
    layOutLane(root, input.finishedShownIn?.has(root.key) === true),
  );
  for (const lane of lanes) {
    for (const activity of Object.keys(counts) as AgentActivity[]) {
      counts[activity] += lane.counts[activity];
    }
  }
  return { lanes, groups, counts };
}

/**
 * Depth sets the column and each leaf takes the next row. A parent shares its first child's row,
 * so the thread a lane belongs to stays at the top however many agents it started.
 */
function layOutLane(root: Draft, showFinished: boolean): AgentLane {
  const nodes: AgentNode[] = [];
  const edges: AgentEdge[] = [];
  const counts = emptyActivityCounts();
  let rows = 0;
  let maxDepth = 0;
  let finishedCount = 0;

  const place = (draft: Draft, depth: number, edgeKind: AgentEdgeKind | null): void => {
    maxDepth = Math.max(maxDepth, depth);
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
      edgeKind,
      depth,
      x: depth * (NODE_WIDTH + COLUMN_GAP),
      y: rows * (NODE_HEIGHT + ROW_GAP),
    });
    const children = draft.children.filter((child) => {
      if (!isFinished(child)) return true;
      // What it started is finished too. Drawn, each of those is counted on its own turn.
      finishedCount += showFinished ? 1 : familyOf(child).length;
      return showFinished;
    });
    if (children.length === 0) rows += 1;
    for (const child of children) {
      place(child, depth + 1, child.edgeKind);
      edges.push({
        key: `${draft.key}->${child.key}`,
        from: draft.key,
        to: child.key,
        kind: child.edgeKind,
        live: child.activity === "working",
      });
    }
  };
  place(root, 0, null);

  return {
    key: root.key,
    root: nodes[0]!,
    nodes,
    edges,
    width: (maxDepth + 1) * NODE_WIDTH + maxDepth * COLUMN_GAP,
    height: Math.max(
      rows * (NODE_HEIGHT + ROW_GAP) - ROW_GAP,
      finishedCount === 0 ? 0 : FINISHED_BUTTON_Y + FINISHED_BUTTON_HEIGHT,
    ),
    agentCount: Object.values(counts).reduce((sum, count) => sum + count, 0),
    finishedCount,
    showsFinished: showFinished,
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

/** Right from the parent, down a trunk its siblings share, then right into the child. */
export function edgePath(from: Pick<AgentNode, "x" | "y">, to: Pick<AgentNode, "x" | "y">) {
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_HEIGHT / 2;
  if (y1 === y2) return `M ${x1} ${y1} H ${x2}`;
  const trunk = (x1 + x2) / 2;
  const r = 8;
  return `M ${x1} ${y1} H ${trunk - r} Q ${trunk} ${y1} ${trunk} ${y1 + r} V ${y2 - r} Q ${trunk} ${y2} ${trunk + r} ${y2} H ${x2}`;
}

export interface CompanionPanes {
  /** The file tree; shown only beside the code. */
  readonly files: boolean;
  readonly code: boolean;
  readonly agents: boolean;
}

/**
 * Shows or hides one panel. Code and agents share the window, so hiding one gives the other all of
 * it, and hiding the last one brings the other back instead of leaving the window blank.
 */
export function togglePane(panes: CompanionPanes, pane: keyof CompanionPanes): CompanionPanes {
  const next = { ...panes, [pane]: !panes[pane] };
  if (next.code || next.agents) return next;
  return pane === "code" ? { ...next, agents: true } : { ...next, code: true };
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

/**
 * The thread the user had open last, by the server's visited watermark. A thread they never opened,
 * such as a subagent working in the background, counts only when they have opened none.
 */
export function lastVisitedThread<
  Shell extends Pick<EnvironmentThreadShell, "archivedAt" | "updatedAt" | "lastVisitedAt">,
>(shells: ReadonlyArray<Shell>): Shell | null {
  let best: Shell | null = null;
  for (const shell of shells) {
    if (shell.archivedAt !== null) continue;
    if (best === null || visitedAfter(shell, best)) best = shell;
  }
  return best;
}

function visitedAfter(
  a: Pick<EnvironmentThreadShell, "updatedAt" | "lastVisitedAt">,
  b: Pick<EnvironmentThreadShell, "updatedAt" | "lastVisitedAt">,
): boolean {
  const aVisited = a.lastVisitedAt ?? null;
  const bVisited = b.lastVisitedAt ?? null;
  if (aVisited !== null && bVisited !== null) return aVisited > bVisited;
  if (aVisited !== null || bVisited !== null) return aVisited !== null;
  return a.updatedAt > b.updatedAt;
}
