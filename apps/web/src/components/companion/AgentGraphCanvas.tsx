import { useGT } from "gt-react";
import { BotIcon, GitForkIcon, GlobeIcon, WorkflowIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { cn } from "../../lib/utils";
import {
  type AgentActivity,
  type AgentEdgeKind,
  type AgentGraph,
  type AgentLane,
  type AgentNode,
  LANE_HEADER_HEIGHT,
  NODE_HEIGHT,
  NODE_WIDTH,
  edgePath,
  laneRect,
} from "./agentGraph.logic";

export interface CanvasView {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
export const INITIAL_VIEW: CanvasView = { x: 0, y: 0, k: 1 };

const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** Zooms about a point in the canvas's own coordinates, so the point under the cursor stays put. */
function zoomAbout(view: CanvasView, k: number, px: number, py: number): CanvasView {
  const next = clampZoom(k);
  return {
    k: next,
    x: px - ((px - view.x) / view.k) * next,
    y: py - ((py - view.y) / view.k) * next,
  };
}

export function fitView(graph: AgentGraph, width: number, height: number): CanvasView {
  if (graph.width === 0 || graph.height === 0 || width === 0 || height === 0) return INITIAL_VIEW;
  const k = clampZoom(Math.min(width / graph.width, height / graph.height, 1));
  return { k, x: (width - graph.width * k) / 2, y: Math.max(0, (height - graph.height * k) / 2) };
}

const DOT_CLASS: Record<AgentActivity, string> = {
  "needs-you": "bg-amber-500 motion-safe:animate-pulse",
  working: "bg-emerald-500 motion-safe:animate-pulse",
  waiting: "bg-sky-500",
  failed: "bg-red-500",
  idle: "bg-muted-foreground/40",
};

const NODE_CLASS: Record<AgentActivity, string> = {
  "needs-you": "border-amber-500/70 shadow-[0_0_0_3px] shadow-amber-500/15",
  working: "border-emerald-500/70 shadow-[0_0_0_3px] shadow-emerald-500/15",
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

export function useActivityLabel() {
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

/** Labels for nodes whose source has no title of its own. */
export function useNodeLabels() {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  return {
    title: (node: AgentNode): string => {
      if (node.title !== "") return node.title;
      if (node.kind === "workflow") return gt`Workflow run`;
      if (node.kind === "remote") return gt`Thread on another machine`;
      return gt`Untitled thread`;
    },
    subtitle: (node: AgentNode): string => {
      if (node.subtitle !== null) return node.subtitle;
      if (node.kind === "workflow") return gt`Workflow run`;
      if (node.kind === "remote") return gt`Linked environment`;
      return activityLabel(node.activity);
    },
  };
}

export function ActivityDot(props: {
  readonly activity: AgentActivity;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        DOT_CLASS[props.activity],
        props.className,
      )}
    />
  );
}

/** "4 agents · 1 working · 1 needs you": what a lane holds, busiest first. */
export function useLaneSummary() {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  return (lane: Pick<AgentLane, "agentCount" | "counts">): string => {
    const parts = [lane.agentCount === 1 ? gt`1 agent` : gt`${{ count: lane.agentCount }} agents`];
    for (const activity of ["needs-you", "working", "waiting", "failed"] as const) {
      const count = lane.counts[activity];
      if (count > 0) parts.push(`${count} ${activityLabel(activity).toLowerCase()}`);
    }
    return parts.join(" · ");
  };
}

function laneActivity(lane: AgentLane): AgentActivity {
  for (const activity of ["needs-you", "working", "waiting", "failed"] as const) {
    if (lane.counts[activity] > 0) return activity;
  }
  return "idle";
}

function NodeKindIcon(props: { readonly node: AgentNode }) {
  const className = "size-3.5 shrink-0 text-muted-foreground";
  if (props.node.kind === "workflow") return <WorkflowIcon className={className} />;
  if (props.node.kind === "remote") return <GlobeIcon className={className} />;
  if (props.node.shell?.forkedFrom != null) return <GitForkIcon className={className} />;
  return <BotIcon className={className} />;
}

export function AgentGraphCanvas(props: {
  readonly graph: AgentGraph;
  readonly selectedKey: string | null;
  readonly onSelect: (key: string | null) => void;
  readonly onOpen: (node: AgentNode) => void;
  readonly view: CanvasView;
  readonly onViewChange: (view: CanvasView) => void;
}) {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  const labels = useNodeLabels();
  const laneSummary = useLaneSummary();
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    view: CanvasView;
    moved: boolean;
  } | null>(null);
  const [panning, setPanning] = useState(false);
  const { graph, view, onViewChange } = props;
  const positions = new Map(graph.nodes.map((node) => [node.key, node]));
  const selectedLaneKey =
    props.selectedKey === null ? null : (positions.get(props.selectedKey)?.laneKey ?? null);

  // React registers wheel listeners as passive, and zoom must keep the page from scrolling.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a non-passive wheel listener on the canvas node so zoom can stop the page scrolling
  useEffect(() => {
    const element = containerRef.current;
    if (element === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) > Math.abs(event.deltaX) * 2) {
        onViewChange(zoomAbout(view, view.k * Math.exp(-event.deltaY * 0.0015), px, py));
      } else {
        onViewChange({ ...view, x: view.x - event.deltaX, y: view.y - event.deltaY });
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [view, onViewChange]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as Element).closest("[data-agent-node]")) return;
    dragRef.current = { startX: event.clientX, startY: event.clientY, view, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPanning(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    onViewChange({ ...drag.view, x: drag.view.x + dx, y: drag.view.y + dy });
  };
  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    setPanning(false);
    // A click on empty canvas clears the selection; a drag does not.
    if (drag !== null && !drag.moved) props.onSelect(null);
  };

  return (
    <div
      ref={containerRef}
      role="application"
      aria-label={gt`Agent map`}
      className={cn(
        "relative min-h-0 flex-1 touch-none overflow-hidden select-none",
        "bg-muted/20",
        panning ? "cursor-grabbing" : "cursor-grab",
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          width: graph.width,
          height: graph.height,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
        }}
      >
        {graph.lanes.map((lane) => {
          const rect = laneRect(graph, lane);
          const active = lane.key === selectedLaneKey;
          return (
            <div
              key={lane.key}
              className={cn(
                "pointer-events-none absolute rounded-xl border",
                active ? "border-primary/40 bg-primary/5" : "border-border/60",
                !active && lane.index % 2 === 0 ? "bg-muted/40" : null,
                !active && lane.index % 2 === 1 ? "bg-background/60" : null,
              )}
              style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
            >
              <button
                type="button"
                data-agent-node
                onClick={() => props.onSelect(lane.root.key)}
                className="pointer-events-auto flex w-full cursor-pointer items-center gap-2 rounded-t-xl px-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                style={{ height: LANE_HEADER_HEIGHT }}
              >
                <span className="shrink-0 rounded-md bg-muted px-1.5 font-mono text-muted-foreground text-xs tabular-nums">
                  {lane.index}
                </span>
                <ActivityDot activity={laneActivity(lane)} />
                <span className="min-w-0 truncate font-medium text-foreground text-xs">
                  {labels.title(lane.root)}
                </span>
                <span className="shrink-0 text-muted-foreground text-xs">{laneSummary(lane)}</span>
              </button>
            </div>
          );
        })}
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-visible"
          width={graph.width}
          height={graph.height}
        >
          {graph.edges.map((edge) => {
            const from = positions.get(edge.from);
            const to = positions.get(edge.to);
            if (from === undefined || to === undefined) return null;
            const dim = to.dormant && !edge.live;
            return (
              <path
                key={edge.key}
                d={edgePath(from, to)}
                fill="none"
                strokeWidth={edge.live ? 2 : 1.5}
                strokeDasharray={edge.kind === "delegated" || edge.live ? "6 4" : undefined}
                className={cn(
                  EDGE_CLASS[edge.kind],
                  edge.live && "companion-edge-flow",
                  dim && "opacity-40",
                )}
              />
            );
          })}
        </svg>
        {graph.nodes.map((node) => {
          const selected = node.key === props.selectedKey;
          return (
            <button
              key={node.key}
              type="button"
              data-agent-node
              aria-pressed={selected}
              aria-label={`${labels.title(node)}, ${activityLabel(node.activity)}`}
              onClick={() => props.onSelect(node.key)}
              onDoubleClick={() => props.onOpen(node)}
              className={cn(
                "absolute flex cursor-pointer flex-col justify-center gap-1 rounded-lg border bg-card px-3 text-left transition-[border-color,box-shadow,opacity]",
                "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                NODE_CLASS[node.activity],
                node.kind !== "thread" && "border-dashed bg-card/60",
                node.dormant && !selected && "opacity-55",
                selected && "ring-2 ring-primary",
              )}
              style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <ActivityDot activity={node.activity} />
                <NodeKindIcon node={node} />
                <span className="truncate font-medium text-foreground text-sm">
                  {labels.title(node)}
                </span>
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
                <span className="truncate">{labels.subtitle(node)}</span>
                {node.runningSubagents > 0 ? (
                  <span className="ml-auto shrink-0 rounded-full bg-primary/10 px-1.5 text-primary tabular-nums">
                    {gt`${{ count: node.runningSubagents }} sub`}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
