import { useAtomValue } from "@effect/atom-react";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { deriveWorkspaceMutationId } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { FolderGit2Icon } from "lucide-react";
import { type CSSProperties, Suspense, lazy, useState } from "react";

import { resolveDiffPathForWorkspace } from "../../diffFileActions";
import { useDiffPanelStore } from "../../diffPanelStore";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../../hooks/useResizableWidth";
import { useQuietThreadVisibleTurnItems, useThreadCheckpointSummaries } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { vcsEnvironment } from "../../state/vcs";
import { FileSurfaceLoading } from "../files/fileSurfaceChrome";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { type ChangeSource, ChangesPane } from "./ChangesPane";
import { turnBreakdowns } from "./changes.logic";
import { type FilePresence, occupiedFolders } from "./liveActivity.logic";

const DiffPanel = lazy(() => import("../DiffPanel"));
const FileBrowserPanel = lazy(() => import("../files/FileBrowserPanel"));
const FilePreviewPanel = lazy(() => import("../files/FilePreviewPanel"));

/** The working dot's color, for the tree, which draws in its own shadow root. */
const WORKING_COLOR = "var(--color-emerald-500)";
const TREE_MIN_WIDTH = 180;
const TREE_MAX_WIDTH = 560;

/** What the left and middle of the workspace show; kept while the user moves between agents. */
export interface WorkspaceMode {
  readonly side: "files" | "changes";
  readonly main: "edit" | "diff";
}

interface DiffFocus {
  readonly source: ChangeSource;
  /** From the repository's root; null shows the diff from its top. */
  readonly path: string | null;
  readonly requestId: number;
}

interface TreeSelection {
  /** What the tree highlights: the open file, or a folder picked in the breadcrumbs. */
  readonly path: string | null;
  readonly revealId: number;
}

/**
 * One checkout as an editor shows it: T3's file tree or the list of changes on the left, and the
 * file beside it, to edit or as a diff.
 * Comments on a selection go to the composer of the thread it is opened for.
 */
export function CodeWorkspace(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  readonly projectId: ProjectId;
  /** Null in a project with no threads: its files can be listed, but T3 opens a file for a thread. */
  readonly threadRef: ScopedThreadRef | null;
  /** The agent whose worktree this is; null for the project's own checkout. */
  readonly worktreeOf: string | null;
  /** Changes when any agent in this checkout starts or stops. */
  readonly checkoutActivity: string;
  /** Where working agents are in this checkout, by path from its root. */
  readonly presence: ReadonlyMap<string, FilePresence>;
  readonly showTree: boolean;
  readonly openPath: string | null;
  readonly onOpenPath: (relativePath: string) => void;
  readonly mode: WorkspaceMode;
  readonly onModeChange: (mode: WorkspaceMode) => void;
}) {
  const gt = useGT();
  const { threadRef, mode, onModeChange } = props;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(props.environmentId))?.availableEditors ?? [];
  const turnItems = useQuietThreadVisibleTurnItems(threadRef);
  const checkpoints = useThreadCheckpointSummaries(threadRef);
  // Files are read again after each tool this thread runs, and when another agent here stops.
  const revision = `${deriveWorkspaceMutationId(turnItems, checkpoints.at(-1)?.completedAt ?? null) ?? ""}\u0000${props.checkoutActivity}`;
  const [selection, setSelection] = useState<TreeSelection>({ path: props.openPath, revealId: 0 });
  const [pendingPaths, setPendingPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [focus, setFocus] = useState<DiffFocus>({
    source: { kind: "uncommitted" },
    path: null,
    requestId: 0,
  });
  const statusAtom = vcsEnvironment.status({
    environmentId: props.environmentId,
    input: { cwd: props.cwd },
  });
  const statusQuery = useEnvironmentQuery(revisionedQuery(statusAtom, revision));
  const status = statusQuery.data;
  const turns = turnBreakdowns(checkpoints, turnItems);
  const repositoryRoot = status?.workingTree.rootPath;
  const changedCount = status?.workingTree.fileCount ?? status?.workingTree.files.length ?? 0;
  const workspacePathOf = (path: string) =>
    resolveDiffPathForWorkspace({ filePath: path, workspaceRoot: props.cwd, repositoryRoot });
  const tree = useResizableWidth({
    storageKey: "t3code.companion.treeWidth",
    defaultWidth: 264,
    minWidth: TREE_MIN_WIDTH,
    maxWidth: TREE_MAX_WIDTH,
    edge: "right",
  });

  const openFile = (relativePath: string) => {
    props.onOpenPath(relativePath);
    setSelection((current) => ({ path: relativePath, revealId: current.revealId + 1 }));
  };
  const editFile = (relativePath: string) => {
    openFile(relativePath);
    onModeChange({ ...mode, main: "edit" });
  };
  const showChange = (source: ChangeSource, path: string | null) => {
    if (threadRef === null) return;
    const store = useDiffPanelStore.getState();
    if (source.kind === "turn") store.selectTurn(threadRef, source.runId, path ?? undefined);
    else store.selectGitScope(threadRef, source.kind === "branch" ? "branch" : "unstaged");
    setFocus((current) => ({ source, path, requestId: current.requestId + 1 }));
    // The same file is then a click away in the editor.
    const workspacePath = path === null ? null : workspacePathOf(path);
    if (workspacePath !== null) openFile(workspacePath);
    onModeChange({ ...mode, main: "diff" });
  };
  const showMain = (main: WorkspaceMode["main"]) => {
    if (main === "edit") {
      onModeChange({ ...mode, main });
      return;
    }
    // From the editor, the diff opens on the same file when it has uncommitted changes.
    const changed = status?.workingTree.files.find(
      (file) => workspacePathOf(file.path) === props.openPath,
    );
    if (changed !== undefined) showChange({ kind: "uncommitted" }, changed.path);
    else showChange(focus.source, null);
  };
  const folders = occupiedFolders(props.presence);
  const rowNote = (path: string, expanded: boolean) => {
    const inside = expanded ? undefined : folders.get(path);
    if (inside !== undefined) {
      return { text: "●", title: inside.join(", "), color: WORKING_COLOR };
    }
    const file = props.presence.get(path);
    if (file === undefined) return null;
    if (file.here.length > 1) {
      return {
        text: gt`● ${{ count: file.here.length }} agents`,
        title: file.here.join(", "),
        color: WORKING_COLOR,
      };
    }
    if (file.here.length === 1) {
      return {
        text: file.editing ? gt`● editing` : gt`● reading`,
        title: file.here.join(", "),
        color: WORKING_COLOR,
      };
    }
    return file.editedBy.length > 0 ? { text: gt`edited`, title: file.editedBy.join(", ") } : null;
  };
  const openFileEditors =
    props.openPath === null ? [] : (props.presence.get(props.openPath)?.editedBy ?? []);
  const saving = props.openPath !== null && pendingPaths.has(props.openPath);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-muted-foreground text-xs">
        <FolderGit2Icon className="size-3.5 shrink-0" />
        <span className="max-w-1/2 shrink-0 truncate">
          {props.worktreeOf !== null ? (
            <T>
              Worktree of{" "}
              <span className="text-foreground">
                <Var>{props.worktreeOf}</Var>
              </span>
            </T>
          ) : (
            <T>Project files</T>
          )}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono opacity-80">{props.cwd}</span>
        {mode.main === "edit" && props.openPath !== null ? (
          <span role="status" className="max-w-1/2 shrink-0 truncate">
            {saving ? (
              <T>Saving…</T>
            ) : openFileEditors.length > 0 ? (
              <span className="text-warning-foreground">
                {gt`Being edited by ${{ agents: openFileEditors.join(", ") }}`}
              </span>
            ) : (
              <T>Edits save as you type</T>
            )}
          </span>
        ) : null}
        <ToggleGroup
          aria-label={gt`How to show the file`}
          value={[mode.main]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "edit" || value === "diff") showMain(value);
          }}
        >
          <Toggle value="edit">{gt`Edit`}</Toggle>
          <Toggle value="diff" disabled={threadRef === null}>{gt`Diff`}</Toggle>
        </ToggleGroup>
      </header>
      <div className="flex min-h-0 flex-1">
        {props.showTree ? (
          <aside
            aria-label={gt`File explorer`}
            className="relative flex min-h-0 max-w-1/2 shrink-0 border-r"
            style={
              {
                [RESIZABLE_WIDTH_PROPERTY]: `${tree.width}px`,
                width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
              } as CSSProperties
            }
          >
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center border-b px-2 py-1">
                <ToggleGroup
                  aria-label={gt`What to list`}
                  value={[mode.side]}
                  onValueChange={(next) => {
                    const value = next[0];
                    if (value === "files" || value === "changes") {
                      onModeChange({ ...mode, side: value });
                    }
                  }}
                >
                  <Toggle value="files">{gt`Files`}</Toggle>
                  <Toggle value="changes">
                    {gt`Changes`}
                    {changedCount > 0 ? (
                      <span className="rounded-full bg-primary/10 px-1.5 text-primary text-xs tabular-nums">
                        {changedCount}
                      </span>
                    ) : null}
                  </Toggle>
                </ToggleGroup>
              </div>
              {mode.side === "changes" ? (
                <ChangesPane
                  status={status}
                  error={statusQuery.error}
                  turns={turns}
                  source={focus.source}
                  selectedPath={mode.main === "diff" ? focus.path : null}
                  onSelect={showChange}
                />
              ) : (
                <Suspense fallback={<FileSurfaceLoading className="flex-1" />}>
                  <FileBrowserPanel
                    environmentId={props.environmentId}
                    cwd={props.cwd}
                    projectName={props.projectName}
                    selectedPath={selection.path}
                    selectedPathRevealId={selection.revealId}
                    onOpenFile={editFile}
                    workspaceMutationId={revision}
                    rowNote={rowNote}
                  />
                </Suspense>
              )}
            </div>
            <RightPanelResizeHandle
              handlers={tree.handlers}
              label={gt`Resize file explorer`}
              className="-right-1 left-auto"
              tabIndex={0}
              aria-valuenow={tree.width}
              aria-valuemin={TREE_MIN_WIDTH}
              aria-valuemax={TREE_MAX_WIDTH}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                tree.setWidth(tree.width + (event.key === "ArrowRight" ? 16 : -16));
              }}
            />
          </aside>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1">
          {threadRef !== null && mode.main === "diff" ? (
            <Suspense fallback={<FileSurfaceLoading className="flex-1" />}>
              <DiffPanel
                key={threadRef.threadId}
                mode="embedded"
                threadRef={threadRef}
                composerDraftTarget={threadRef}
                workspaceMutationId={revision}
                visible
                revealFile={
                  focus.path === null ? null : { path: focus.path, requestId: focus.requestId }
                }
                onOpenFile={editFile}
              />
            </Suspense>
          ) : threadRef !== null && props.openPath !== null ? (
            <Suspense fallback={<FileSurfaceLoading className="flex-1" />}>
              <FilePreviewPanel
                externalExplorer
                environmentId={props.environmentId}
                cwd={props.cwd}
                projectName={props.projectName}
                projectId={props.projectId}
                threadRef={threadRef}
                composerDraftTarget={threadRef}
                keybindings={keybindings}
                availableEditors={availableEditors}
                openInShortcutEnabled={false}
                relativePath={props.openPath}
                revealLine={null}
                revealRequestId={selection.revealId}
                onOpenFile={openFile}
                // The open file stays put; the tree shows the folder.
                onNavigateFolder={(path) => {
                  if (path === "") return;
                  setSelection((current) => ({ path, revealId: current.revealId + 1 }));
                }}
                folderTrail={undefined}
                onPendingChange={(path, pending) =>
                  setPendingPaths((previous) => {
                    const next = new Set(previous);
                    if (pending) next.add(path);
                    else next.delete(path);
                    return next;
                  })
                }
                selectedFilePending={pendingPaths.has(props.openPath)}
                workspaceMutationId={revision}
              />
            </Suspense>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  <T>No file open</T>
                </EmptyTitle>
                <EmptyDescription>
                  {threadRef === null ? (
                    <T>Start a thread in this project to open its files here.</T>
                  ) : (
                    <T>Pick a file on the left to read or edit it.</T>
                  )}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
      </div>
    </div>
  );
}
