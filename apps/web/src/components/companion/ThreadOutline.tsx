import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { ActivityDot, useActivityLabel, useLaneSummary, useNodeLabels } from "./AgentGraphCanvas";
import type { AgentEdgeKind, AgentGraph, AgentTree } from "./agentGraph.logic";

/**
 * The project's threads as a nested list: each top-level thread, numbered as its lane in the map,
 * with the agents it started indented under it.
 */
export function ThreadOutline(props: {
  readonly graph: AgentGraph;
  readonly selectedKey: string | null;
  readonly onSelect: (key: string) => void;
  readonly onOpen: (key: string) => void;
}) {
  const gt = useGT();
  const laneSummary = useLaneSummary();
  // Collapsed rows, by node key. Everything starts open so the breakdown shows at a glance.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <nav aria-label={gt`Threads in this project`} className="flex min-h-0 flex-col overflow-y-auto">
      <ol className="flex flex-col gap-2 p-2">
        {props.graph.lanes.map((lane, index) => {
          const tree = props.graph.trees[index]!;
          return (
            <li key={lane.key} className="rounded-lg border bg-card">
              <div className="flex items-start gap-1 px-1 pt-1">
                <span className="mt-1.5 ml-1 shrink-0 rounded-md bg-muted px-1.5 font-mono text-muted-foreground text-xs tabular-nums">
                  {lane.index}
                </span>
                <div className="min-w-0 flex-1">
                  <OutlineRow
                    tree={tree}
                    depth={0}
                    selectedKey={props.selectedKey}
                    collapsed={collapsed}
                    onToggle={toggle}
                    onSelect={props.onSelect}
                    onOpen={props.onOpen}
                    emphasize
                  />
                </div>
              </div>
              <p className="truncate px-3 pb-1.5 text-muted-foreground text-xs">
                {laneSummary(lane)}
              </p>
              {tree.children.length > 0 && !collapsed.has(tree.node.key) ? (
                <ul className="flex flex-col border-t py-1">
                  {tree.children.map((child) => (
                    <OutlineBranch
                      key={child.node.key}
                      tree={child}
                      depth={1}
                      selectedKey={props.selectedKey}
                      collapsed={collapsed}
                      onToggle={toggle}
                      onSelect={props.onSelect}
                      onOpen={props.onOpen}
                    />
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

interface RowProps {
  readonly tree: AgentTree;
  readonly depth: number;
  readonly selectedKey: string | null;
  readonly collapsed: ReadonlySet<string>;
  readonly onToggle: (key: string) => void;
  readonly onSelect: (key: string) => void;
  readonly onOpen: (key: string) => void;
}

function OutlineBranch(props: RowProps) {
  const open = !props.collapsed.has(props.tree.node.key);
  return (
    <li>
      <OutlineRow {...props} />
      {open && props.tree.children.length > 0 ? (
        <ul className="flex flex-col">
          {props.tree.children.map((child) => (
            <OutlineBranch key={child.node.key} {...props} tree={child} depth={props.depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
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

function OutlineRow(props: RowProps & { readonly emphasize?: boolean }) {
  const gt = useGT();
  const labels = useNodeLabels();
  const activityLabel = useActivityLabel();
  const relationLabel = useRelationLabel();
  const { node, children } = props.tree;
  const selected = node.key === props.selectedKey;
  const open = !props.collapsed.has(node.key);
  const relation = relationLabel(node.edgeKind);
  return (
    <div
      className={cn(
        "group flex min-w-0 items-center gap-1 rounded-md pr-2",
        selected ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
        node.dormant && !selected && "opacity-60",
      )}
      // Each level steps in by the width of a toggle, so a branch reads as one column.
      style={{ paddingLeft: props.emphasize ? 0 : 8 + (props.depth - 1) * 16 }}
    >
      {children.length > 0 ? (
        <button
          type="button"
          aria-label={open ? gt`Collapse` : gt`Expand`}
          aria-expanded={open}
          onClick={() => props.onToggle(node.key)}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <ChevronRightIcon className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        </button>
      ) : (
        <span aria-hidden className="size-5 shrink-0" />
      )}
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => props.onSelect(node.key)}
        onDoubleClick={() => props.onOpen(node.key)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <ActivityDot activity={node.activity} />
        <span className={cn("min-w-0 flex-1 truncate text-sm", props.emphasize && "font-medium")}>
          {labels.title(node)}
        </span>
        {relation !== null ? (
          <span className="shrink-0 rounded-sm border px-1 text-muted-foreground text-xs">
            {relation}
          </span>
        ) : null}
        {node.activity !== "idle" ? (
          <span className="shrink-0 text-muted-foreground text-xs">
            {activityLabel(node.activity)}
          </span>
        ) : null}
      </button>
    </div>
  );
}
