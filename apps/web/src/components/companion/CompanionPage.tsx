import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, MaximizeIcon, PictureInPicture2Icon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useProjects, useThreadShells } from "../../state/entities";
import { popOutThread } from "../../threadPopoutActions";
import { threadPopoutsSupported } from "../../threadPopoutStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  ActivityDot,
  AgentGraphCanvas,
  type CanvasView,
  INITIAL_VIEW,
  fitView,
  useActivityLabel,
  useNodeLabels,
} from "./AgentGraphCanvas";
import {
  type AgentActivity,
  type AgentGraph,
  type AgentGraphScope,
  type AgentNode,
  buildAgentGraph,
} from "./agentGraph.logic";

export interface CompanionSearch {
  readonly project?: string | undefined;
  readonly scope?: AgentGraphScope | undefined;
}

const ALL_PROJECTS = "all";
const SUMMARY_ORDER: ReadonlyArray<AgentActivity> = ["needs-you", "working", "waiting", "failed"];

function threadRef(shell: EnvironmentThreadShell): ScopedThreadRef {
  return { environmentId: shell.environmentId, threadId: shell.id };
}

/** The project whose thread changed last: where the user was most likely just working. */
function mostRecentProjectId(shells: ReadonlyArray<EnvironmentThreadShell>): string | null {
  let best: EnvironmentThreadShell | null = null;
  for (const shell of shells) {
    if (shell.archivedAt !== null) continue;
    if (best === null || shell.updatedAt > best.updatedAt) best = shell;
  }
  return best?.projectId ?? null;
}

export function CompanionPage(props: {
  readonly search: CompanionSearch;
  readonly onSearchChange: (search: CompanionSearch) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const activityLabel = useActivityLabel();
  const shells = useThreadShells();
  const projects = useProjects().filter((project) => project.archivedAt == null);
  const [now] = useState(() => Date.now());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [view, setView] = useState<CanvasView>(INITIAL_VIEW);
  const canvasHostRef = useRef<HTMLDivElement>(null);

  const scope = props.search.scope ?? "recent";
  const requestedProject = props.search.project;
  const projectId =
    requestedProject === ALL_PROJECTS
      ? null
      : (requestedProject ?? mostRecentProjectId(shells) ?? projects[0]?.id ?? null);
  const graph: AgentGraph = buildAgentGraph({ shells, projectId, scope, now });
  const selected = graph.nodes.find((node) => node.key === selectedKey) ?? null;
  const projectTitle = (id: string) =>
    projects.find((project) => project.id === id)?.title ?? gt`Unknown project`;

  const openThread = (node: AgentNode) => {
    if (node.shell === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef(node.shell)),
    });
  };
  const fit = () => {
    const host = canvasHostRef.current;
    if (host === null) return;
    setView(fitView(graph, host.clientWidth, host.clientHeight));
  };
  const openCompanionWindow = () => {
    window.open(window.location.href, "t3-companion", "popup,width=1280,height=820");
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("companion", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Agent map breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T>Agent map</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="flex shrink-0 items-center gap-2">
            <Select
              value={projectId ?? ALL_PROJECTS}
              onValueChange={(value) => {
                if (value === null) return;
                setSelectedKey(null);
                props.onSearchChange({ ...props.search, project: value });
              }}
            >
              <SelectTrigger aria-label={gt`Project`} className="min-w-44" size="sm">
                <SelectValue>
                  {projectId === null ? gt`All projects` : projectTitle(projectId)}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL_PROJECTS}>{gt`All projects`}</SelectItem>
                {projects.map((project) => (
                  <SelectItem key={`${project.environmentId}:${project.id}`} value={project.id}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <ToggleGroup
              aria-label={gt`Which threads to show`}
              value={[scope]}
              onValueChange={(next) => {
                const value = next[0];
                if (value !== "active" && value !== "recent" && value !== "all") return;
                props.onSearchChange({ ...props.search, scope: value });
              }}
            >
              <Toggle value="active">{gt`Active`}</Toggle>
              <Toggle value="recent">{gt`Today`}</Toggle>
              <Toggle value="all">{gt`All`}</Toggle>
            </ToggleGroup>
            <Button size="icon-sm" variant="ghost" aria-label={gt`Fit to view`} onClick={fit}>
              <MaximizeIcon />
            </Button>
            {isElectron ? null : (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Open the agent map in its own window`}
                onClick={openCompanionWindow}
              >
                <ExternalLinkIcon />
              </Button>
            )}
          </div>
        </WorkspacePageHeader>

        <div className="flex items-center gap-3 border-b px-4 py-1.5 text-muted-foreground text-xs">
          {SUMMARY_ORDER.map((activity) => (
            <span key={activity} className="inline-flex items-center gap-1.5 tabular-nums">
              <ActivityDot activity={activity} />
              {activityLabel(activity)}
              <span className="text-foreground">{graph.counts[activity]}</span>
            </span>
          ))}
          <span className="ml-auto">
            <T>Scroll to zoom, drag to pan, double-click a node to open its thread.</T>
          </span>
        </div>

        <div className="flex min-h-0 flex-1">
          <div ref={canvasHostRef} className="flex min-h-0 min-w-0 flex-1">
            {graph.nodes.length === 0 ? (
              <Empty className="flex-1">
                <EmptyHeader>
                  <EmptyTitle>
                    <T>No agents to show</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    {scope === "all" ? (
                      <T>This project has no threads yet.</T>
                    ) : (
                      <T>Nothing is running here. Show more with Today or All.</T>
                    )}
                  </EmptyDescription>
                </EmptyHeader>
                {scope !== "all" ? (
                  <EmptyContent>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => props.onSearchChange({ ...props.search, scope: "all" })}
                    >
                      <T>Show all threads</T>
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            ) : (
              <AgentGraphCanvas
                graph={graph}
                selectedKey={selected?.key ?? null}
                onSelect={setSelectedKey}
                onOpen={openThread}
                view={view}
                onViewChange={setView}
              />
            )}
          </div>
          {selected !== null ? (
            <AgentDetails
              node={selected}
              graph={graph}
              projectTitle={
                projectId === null && selected.shell ? projectTitle(selected.shell.projectId) : null
              }
              onClose={() => setSelectedKey(null)}
              onSelect={setSelectedKey}
              onOpen={openThread}
            />
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}

function AgentDetails(props: {
  readonly node: AgentNode;
  readonly graph: AgentGraph;
  readonly projectTitle: string | null;
  readonly onClose: () => void;
  readonly onSelect: (key: string) => void;
  readonly onOpen: (node: AgentNode) => void;
}) {
  const gt = useGT();
  const activityLabel = useActivityLabel();
  const labels = useNodeLabels();
  const { node, graph } = props;
  const shell = node.shell;
  const parentEdge = graph.edges.find((edge) => edge.to === node.key);
  const parent = parentEdge
    ? graph.nodes.find((other) => other.key === parentEdge.from)
    : undefined;
  const children = graph.edges
    .filter((edge) => edge.from === node.key)
    .flatMap((edge) => graph.nodes.filter((other) => other.key === edge.to));

  const rows: Array<[string, string]> = [];
  if (props.projectTitle !== null) rows.push([gt`Project`, props.projectTitle]);
  if (shell?.modelSelection?.model) rows.push([gt`Model`, shell.modelSelection.model]);
  if (shell?.branch) rows.push([gt`Branch`, shell.branch]);
  if (shell?.worktreePath) rows.push([gt`Worktree`, shell.worktreePath]);
  if (shell?.workflowRun) rows.push([gt`Workflow step`, shell.workflowRun.step]);
  if (shell?.runtime?.lastError) rows.push([gt`Last error`, shell.runtime.lastError]);

  return (
    <aside
      aria-label={gt`Agent details`}
      className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l bg-background p-4"
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="break-words font-medium text-sm">{labels.title(node)}</h2>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
            <ActivityDot activity={node.activity} />
            {activityLabel(node.activity)}
            {node.dormant ? <span>· {gt`Settled`}</span> : null}
            {shell ? (
              <span>
                · <RelativeTime timestamp={shell.updatedAt} />
              </span>
            ) : null}
          </span>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Close details`}
          onClick={props.onClose}
        >
          <XIcon />
        </Button>
      </div>

      {shell !== null ? (
        <div className="flex gap-2">
          <Button size="sm" onClick={() => props.onOpen(node)}>
            <T>Open thread</T>
          </Button>
          {threadPopoutsSupported ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                popOutThread({ environmentId: shell.environmentId, threadId: shell.id })
              }
            >
              <PictureInPicture2Icon />
              <T>Pop out</T>
            </Button>
          ) : null}
        </div>
      ) : null}

      {rows.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-all">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {parent !== undefined ? (
        <RelatedList title={gt`Started by`} nodes={[parent]} onSelect={props.onSelect} />
      ) : null}
      {children.length > 0 ? (
        <RelatedList
          title={gt`Started ${{ count: children.length }} agents`}
          nodes={children}
          onSelect={props.onSelect}
        />
      ) : null}
      {node.runningSubagents > 0 ? (
        <p className="text-muted-foreground text-xs">
          {gt`${{ count: node.runningSubagents }} provider subagents running inside this thread.`}
        </p>
      ) : null}
    </aside>
  );
}

function RelatedList(props: {
  readonly title: string;
  readonly nodes: ReadonlyArray<AgentNode>;
  readonly onSelect: (key: string) => void;
}) {
  const activityLabel = useActivityLabel();
  const labels = useNodeLabels();
  return (
    <section className="flex flex-col gap-1">
      <h3 className="font-medium text-muted-foreground text-xs">{props.title}</h3>
      <ul className="flex flex-col">
        {props.nodes.map((node) => (
          <li key={node.key}>
            <button
              type="button"
              onClick={() => props.onSelect(node.key)}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ActivityDot activity={node.activity} />
              <span className="min-w-0 flex-1 truncate">{labels.title(node)}</span>
              <span className="shrink-0 text-muted-foreground text-xs">
                {activityLabel(node.activity)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
