import { T, useGT } from "gt-react";
import {
  BotIcon,
  ChevronRightIcon,
  GitForkIcon,
  GlobeIcon,
  LayersIcon,
  PictureInPicture2Icon,
  WorkflowIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { popOutThread } from "../../threadPopoutActions";
import { threadPopoutsSupported } from "../../threadPopoutStore";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  type AgentActivity,
  type AgentEdgeKind,
  type AgentGraph,
  type AgentGraphScope,
  type AgentGroup,
  type AgentLane,
  type AgentNode,
  COLUMN_GAP,
  FINISHED_BUTTON_HEIGHT,
  FINISHED_BUTTON_Y,
  NODE_HEIGHT,
  NODE_WIDTH,
  edgePath,
} from "./agentGraph.logic";
import type { AgentAction, LiveActivity } from "./liveActivity.logic";

/** What an agent is doing, for the second line of its card. */
function useActionLabel() {
  const gt = useGT();
  return ({ kind, target, running }: AgentAction): string | null => {
    // A card has room for a file's name, not its folder.
    const name = target === null ? null : (target.split(/[\\/]/).at(-1) ?? target);
    switch (kind) {
      case "edit":
        if (name === null) return running ? gt`Editing a file` : gt`Edited a file`;
        return running ? gt`Editing ${{ name }}` : gt`Edited ${{ name }}`;
      case "read":
        if (name === null) return running ? gt`Reading a file` : gt`Read a file`;
        return running ? gt`Reading ${{ name }}` : gt`Read ${{ name }}`;
      case "command":
        if (target === null) return running ? gt`Running a command` : gt`Ran a command`;
        return running ? gt`Running ${{ target }}` : gt`Ran ${{ target }}`;
      case "search":
        if (target === null) return running ? gt`Searching` : gt`Searched`;
        return running ? gt`Searching ${{ target }}` : gt`Searched ${{ target }}`;
      case "tool":
        if (target === null) return null;
        return running ? gt`Using ${{ target }}` : gt`Used ${{ target }}`;
    }
  };
}

/** Activities worth counting, most pressing first. */
const COUNTED: ReadonlyArray<AgentActivity> = ["needs-you", "working", "waiting", "failed"];

const DOT_CLASS: Record<AgentActivity, string> = {
  "needs-you": "bg-amber-500 motion-safe:animate-pulse",
  working: "bg-emerald-500 motion-safe:animate-pulse",
  waiting: "bg-sky-500",
  failed: "bg-red-500",
  idle: "bg-muted-foreground/40",
};

const NODE_CLASS: Record<AgentActivity, string> = {
  "needs-you": "border-amber-500/70",
  working: "border-emerald-500/70",
  waiting: "border-sky-500/50",
  failed: "border-red-500/60",
  idle: "border-border",
};

const EDGE_CLASS: Record<AgentEdgeKind, string> = {
  subagent: "stroke-violet-500/70",
  fork: "stroke-sky-500/70",
  delegated: "stroke-amber-500/70",
  workflow: "stroke-emerald-500/60",
  child: "stroke-muted-foreground/40",
};

const LANE_PADDING = 8;
const LANE_GAP = 8;
/** Rows of the packing grid: small, so a lane's span comes close to its height. */
const GRID_ROW = 8;

/** The grid cells a lane covers, so single cards fill the space beside a tall lane. */
function laneSpan(lane: AgentLane, collapsed: boolean) {
  const height = (collapsed ? NODE_HEIGHT : lane.height) + LANE_PADDING * 2 + LANE_GAP;
  const columns = collapsed ? 1 : Math.max(...lane.nodes.map((node) => node.depth)) + 1;
  return {
    gridColumn: `span ${columns}`,
    gridRow: `span ${Math.ceil(height / GRID_ROW)}`,
  };
}

function useActivityLabel() {
  const gt = useGT();
  return (activity: AgentActivity): string => {
    switch (activity) {
      case "needs-you":
        return gt`Needs you`;
      case "working":
        return gt`Working`;
      case "waiting":
        return gt`Waiting`;
      case "failed":
        return gt`Failed`;
      case "idle":
        return gt`Idle`;
    }
  };
}

/** A node's title, with a label by kind for one whose source has none. */
function useNodeTitle() {
  const gt = useGT();
  return (node: AgentNode): string => {
    if (node.title !== "") return node.title;
    if (node.kind === "workflow") return gt`Workflow run`;
    if (node.kind === "remote") return gt`Thread on another machine`;
    return gt`Untitled thread`;
  };
}

function useRelationLabel() {
  const gt = useGT();
  return (kind: AgentEdgeKind | null): string | null => {
    switch (kind) {
      case "subagent":
        return gt`subagent`;
      case "fork":
        return gt`fork`;
      case "delegated":
        return gt`delegated`;
      case "workflow":
        return gt`step`;
      case "child":
      case null:
        return null;
    }
  };
}

/** "4 agents · 1 working · 1 needs you": what a thread started, most pressing first. */
function useLaneSummary() {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  return (lane: AgentLane): string => {
    const parts = [lane.agentCount === 1 ? gt`1 agent` : gt`${{ count: lane.agentCount }} agents`];
    for (const activity of COUNTED) {
      const count = lane.counts[activity];
      if (count > 0) parts.push(`${count} ${activityLabel(activity).toLowerCase()}`);
    }
    return parts.join(" · ");
  };
}

function ActivityDot(props: { readonly activity: AgentActivity }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", DOT_CLASS[props.activity])}
    />
  );
}

function NodeKindIcon(props: { readonly node: AgentNode }) {
  const className = "size-3.5 shrink-0 text-muted-foreground";
  if (props.node.kind === "workflow") return <WorkflowIcon className={className} />;
  if (props.node.kind === "remote") return <GlobeIcon className={className} />;
  if (props.node.edgeKind === "fork") return <GitForkIcon className={className} />;
  return <BotIcon className={className} />;
}

/** T3's thread groups, each ticked while its agents show. */
function GroupsMenu(props: {
  readonly groups: ReadonlyArray<AgentGroup>;
  readonly onHide: (keys: ReadonlyArray<string>, hidden: boolean) => void;
}) {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  const { groups } = props;
  const keys = groups.map((group) => group.key);
  const hiddenCount = groups.filter((group) => group.hidden).length;
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant="outline" />}>
        <LayersIcon />
        {hiddenCount === 0 ? gt`Groups` : gt`Groups: ${{ count: hiddenCount }} hidden`}
      </MenuTrigger>
      <MenuPopup align="end">
        {groups.map((group) => (
          <MenuCheckboxItem
            key={group.key}
            checked={!group.hidden}
            onCheckedChange={(checked) => props.onHide([group.key], !checked)}
          >
            <span className="flex min-w-0 max-w-64 items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{group.name ?? gt`Not in a group`}</span>
              {group.activity === "idle" ? null : (
                <>
                  <ActivityDot activity={group.activity} />
                  <span className="sr-only">{activityLabel(group.activity)}</span>
                </>
              )}
              <span className="text-muted-foreground text-xs tabular-nums">{group.agentCount}</span>
            </span>
          </MenuCheckboxItem>
        ))}
        <MenuSeparator />
        {/* Both stay open: hiding all is the way to then tick just one. */}
        <MenuItem
          closeOnClick={false}
          disabled={hiddenCount === 0}
          onClick={() => props.onHide(keys, false)}
        >
          <T>Show all</T>
        </MenuItem>
        <MenuItem
          closeOnClick={false}
          disabled={hiddenCount === groups.length}
          onClick={() => props.onHide(keys, true)}
        >
          <T>Hide all</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/**
 * Every agent in the project, in one panel. Each top-level thread is a block holding the agents it
 * started, joined by lines; a thread that started none is a single card.
 */
export function AgentsPanel(props: {
  readonly graph: AgentGraph;
  /** What each working agent is doing, by scoped thread key. */
  readonly activities: ReadonlyMap<string, LiveActivity>;
  readonly scope: AgentGraphScope;
  readonly onScopeChange: (scope: AgentGraphScope) => void;
  /** Hides groups, or shows them again, by key. */
  readonly onHideGroups: (keys: ReadonlyArray<string>, hidden: boolean) => void;
  /** Shows a lane's finished subagents, or puts them away again. */
  readonly onShowFinished: (laneKey: string, shown: boolean) => void;
  readonly selected: AgentNode | null;
  readonly onSelect: (key: string) => void;
  readonly onOpenThread: (node: AgentNode) => void;
}) {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  const { graph, scope, selected } = props;
  const selectedShell = selected?.shell ?? null;
  const hiddenGroups = graph.groups.filter((group) => group.hidden).map((group) => group.key);

  return (
    <section aria-label={gt`Agents`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-4 border-b px-3 py-1.5 text-muted-foreground text-xs">
        <h2 className="font-medium text-foreground text-sm">
          <T>Agents</T>
        </h2>
        {COUNTED.map((activity) => (
          <span
            key={activity}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums",
              graph.counts[activity] === 0 && "opacity-60",
            )}
          >
            <ActivityDot activity={activity} />
            {activityLabel(activity)}
            <span className="text-foreground">{graph.counts[activity]}</span>
          </span>
        ))}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {selected !== null && selectedShell !== null ? (
            <>
              <Button size="sm" variant="outline" onClick={() => props.onOpenThread(selected)}>
                <T>Open thread</T>
              </Button>
              {threadPopoutsSupported ? (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Pop out this thread`}
                  onClick={() =>
                    popOutThread({
                      environmentId: selectedShell.environmentId,
                      threadId: selectedShell.id,
                    })
                  }
                >
                  <PictureInPicture2Icon />
                </Button>
              ) : null}
            </>
          ) : null}
          {graph.groups.length > 0 ? (
            <GroupsMenu groups={graph.groups} onHide={props.onHideGroups} />
          ) : null}
          <ToggleGroup
            aria-label={gt`Which threads to show`}
            value={[scope]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "active" || value === "recent" || value === "all") {
                props.onScopeChange(value);
              }
            }}
          >
            <Toggle value="active">{gt`Active`}</Toggle>
            <Toggle value="recent">{gt`Today`}</Toggle>
            <Toggle value="all">{gt`All`}</Toggle>
          </ToggleGroup>
        </div>
      </header>
      {graph.lanes.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              <T>No agents to show</T>
            </EmptyTitle>
            <EmptyDescription>
              {hiddenGroups.length > 0 ? (
                <T>Some groups are hidden, and nothing in the others matches.</T>
              ) : scope === "all" ? (
                <T>This project has no open threads. Settled threads are cleared from here.</T>
              ) : (
                <T>Nothing is running here. Show more with Today or All.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
          {hiddenGroups.length > 0 ? (
            <EmptyContent>
              <Button
                variant="outline"
                size="sm"
                onClick={() => props.onHideGroups(hiddenGroups, false)}
              >
                <T>Show all groups</T>
              </Button>
            </EmptyContent>
          ) : scope !== "all" ? (
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={() => props.onScopeChange("all")}>
                <T>Show all threads</T>
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <ol
          className="grid min-h-0 flex-1 grid-flow-dense content-start items-start gap-x-2 overflow-auto p-2"
          style={{
            // A lane's columns are its cards and the gaps its lines cross, so both line up.
            gridTemplateColumns: `repeat(auto-fill, ${NODE_WIDTH + COLUMN_GAP - LANE_GAP}px)`,
            gridAutoColumns: NODE_WIDTH + COLUMN_GAP - LANE_GAP,
            gridAutoRows: GRID_ROW,
          }}
        >
          {graph.lanes.map((lane) => (
            <Lane
              key={lane.key}
              lane={lane}
              activities={props.activities}
              selectedKey={selected?.key ?? null}
              onShowFinished={(shown) => props.onShowFinished(lane.key, shown)}
              onSelect={props.onSelect}
              onOpenThread={props.onOpenThread}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function Lane(props: {
  readonly lane: AgentLane;
  readonly activities: ReadonlyMap<string, LiveActivity>;
  readonly selectedKey: string | null;
  readonly onShowFinished: (shown: boolean) => void;
  readonly onSelect: (key: string) => void;
  readonly onOpenThread: (node: AgentNode) => void;
}) {
  const gt = useGT();
  const laneSummary = useLaneSummary();
  const [folded, setFolded] = useState(false);
  const { lane } = props;
  const single = lane.nodes.length === 1;
  // A lone card has no arrow to unfold it with.
  const collapsed = folded && !single;
  const nodes = collapsed ? [lane.root] : lane.nodes;
  const positions = new Map(lane.nodes.map((node) => [node.key, node]));

  const body = (
    <div
      className="relative"
      style={
        collapsed
          ? { width: NODE_WIDTH, height: NODE_HEIGHT }
          : { width: lane.width, height: lane.height }
      }
    >
      {collapsed || single ? null : (
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-visible"
          width={lane.width}
          height={lane.height}
        >
          {lane.edges.map((edge) => (
            <path
              key={edge.key}
              d={edgePath(positions.get(edge.from)!, positions.get(edge.to)!)}
              fill="none"
              strokeWidth={edge.live ? 2 : 1.5}
              strokeDasharray={edge.kind === "delegated" || edge.live ? "6 4" : undefined}
              className={cn(EDGE_CLASS[edge.kind], edge.live && "companion-edge-flow")}
            />
          ))}
        </svg>
      )}
      {nodes.map((node) => (
        <AgentCard
          key={node.key}
          node={node}
          action={
            (node.activity === "working" &&
              node.shell !== null &&
              props.activities.get(
                scopedThreadKey({
                  environmentId: node.shell.environmentId,
                  threadId: node.shell.id,
                }),
              )?.action) ||
            null
          }
          summary={node === lane.root && !single ? laneSummary(lane) : null}
          selected={node.key === props.selectedKey}
          onSelect={() => props.onSelect(node.key)}
          onOpenThread={() => props.onOpenThread(node)}
        >
          {node === lane.root && !single ? (
            <button
              type="button"
              aria-label={
                collapsed ? gt`Show the agents it started` : gt`Hide the agents it started`
              }
              aria-expanded={!collapsed}
              onClick={() => setFolded(!collapsed)}
              className="flex h-full w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ChevronRightIcon
                className={cn("size-4 transition-transform", !collapsed && "rotate-90")}
              />
            </button>
          ) : null}
        </AgentCard>
      ))}
      {collapsed || lane.finishedCount === 0 ? null : (
        <FinishedButton
          count={lane.finishedCount}
          shown={lane.showsFinished}
          onShow={props.onShowFinished}
        />
      )}
    </div>
  );
  return (
    <li
      className={cn(
        "w-fit rounded-xl border",
        // One card needs no frame of its own: a border here would only box it twice.
        single && lane.finishedCount === 0 ? "border-transparent" : "border-border/60 bg-muted/30",
      )}
      style={{ ...laneSpan(lane, collapsed), padding: LANE_PADDING }}
    >
      {body}
    </li>
  );
}

function FinishedButton(props: {
  readonly count: number;
  readonly shown: boolean;
  readonly onShow: (shown: boolean) => void;
}) {
  const gt = useGT();
  const { count, shown } = props;
  return (
    <button
      type="button"
      aria-expanded={shown}
      onClick={() => props.onShow(!shown)}
      className="absolute left-0 flex cursor-pointer items-center gap-1 rounded-md px-2 text-muted-foreground text-xs tabular-nums hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      style={{ top: FINISHED_BUTTON_Y, height: FINISHED_BUTTON_HEIGHT, maxWidth: NODE_WIDTH }}
    >
      <ChevronRightIcon
        className={cn("size-3.5 shrink-0 transition-transform", shown && "rotate-90")}
      />
      <span className="truncate">
        {count === 1 ? gt`1 finished subagent` : gt`${{ count }} finished subagents`}
      </span>
    </button>
  );
}

function AgentCard(props: {
  readonly node: AgentNode;
  /** Its latest tool call while it works, shown in place of everything else. */
  readonly action: AgentAction | null;
  /** Shown in place of the model for a thread that started others. */
  readonly summary: string | null;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onOpenThread: () => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  const nodeTitle = useNodeTitle();
  const relationLabel = useRelationLabel();
  const actionLabel = useActionLabel();
  const { node } = props;
  const doing = props.action === null ? null : actionLabel(props.action);
  const detail =
    doing ??
    props.summary ??
    [relationLabel(node.edgeKind), node.subtitle].filter((part) => part !== null).join(" · ");
  return (
    <div
      className={cn(
        "absolute flex rounded-lg border bg-card transition-opacity",
        NODE_CLASS[node.activity],
        node.kind !== "thread" && "border-dashed",
        node.dormant && !props.selected && "opacity-60",
        props.selected && "ring-2 ring-primary",
      )}
      style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
    >
      <button
        type="button"
        aria-pressed={props.selected}
        onClick={props.onSelect}
        onDoubleClick={props.onOpenThread}
        className="flex min-w-0 flex-1 cursor-pointer flex-col justify-center gap-0.5 rounded-lg px-2.5 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex w-full min-w-0 items-center gap-1.5">
          <ActivityDot activity={node.activity} />
          <NodeKindIcon node={node} />
          <span className="min-w-0 flex-1 truncate font-medium text-foreground text-sm">
            {nodeTitle(node)}
          </span>
          {node.activity === "idle" ? (
            <span className="sr-only">{activityLabel(node.activity)}</span>
          ) : (
            <span className="shrink-0 text-muted-foreground text-xs">
              {activityLabel(node.activity)}
            </span>
          )}
        </span>
        <span className="flex w-full min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
          <span className={cn("min-w-0 flex-1 truncate", doing !== null && "text-foreground")}>
            {detail}
          </span>
          {node.runningSubagents > 0 && props.summary === null ? (
            <span className="shrink-0 rounded-full bg-primary/10 px-1.5 text-primary tabular-nums">
              {gt`${{ count: node.runningSubagents }} sub`}
            </span>
          ) : null}
        </span>
      </button>
      {props.children}
    </div>
  );
}
