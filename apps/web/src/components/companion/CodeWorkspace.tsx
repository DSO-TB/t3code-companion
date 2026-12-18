import { useAtomValue } from "@effect/atom-react";
import { deriveWorkspaceMutationId } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { FolderGit2Icon } from "lucide-react";
import { type CSSProperties, Suspense, lazy, useState } from "react";

import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../../hooks/useResizableWidth";
import { useQuietThreadVisibleTurnItems, useThreadCheckpointSummaries } from "../../state/entities";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { FileSurfaceLoading } from "../files/fileSurfaceChrome";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";

const FileBrowserPanel = lazy(() => import("../files/FileBrowserPanel"));
const FilePreviewPanel = lazy(() => import("../files/FilePreviewPanel"));

const TREE_MIN_WIDTH = 180;
const TREE_MAX_WIDTH = 560;

interface TreeSelection {
  /** What the tree highlights: the open file, or a folder picked in the breadcrumbs. */
  readonly path: string | null;
  readonly revealId: number;
}

/**
 * One checkout as an editor shows it: T3's file tree on the left and its file editor beside it.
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
  readonly showTree: boolean;
  readonly openPath: string | null;
  readonly onOpenPath: (relativePath: string) => void;
}) {
  const gt = useGT();
  const { threadRef } = props;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(props.environmentId))?.availableEditors ?? [];
  const turnItems = useQuietThreadVisibleTurnItems(threadRef);
  const checkpoints = useThreadCheckpointSummaries(threadRef);
  // Files are read again after each tool this thread runs, and when another agent here stops.
  const revision = `${deriveWorkspaceMutationId(turnItems, checkpoints.at(-1)?.completedAt ?? null) ?? ""}\u0000${props.checkoutActivity}`;
  const [selection, setSelection] = useState<TreeSelection>({ path: props.openPath, revealId: 0 });
  const [pendingPaths, setPendingPaths] = useState<ReadonlySet<string>>(() => new Set());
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

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-muted-foreground text-xs">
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
        <span className="min-w-0 truncate font-mono opacity-80">{props.cwd}</span>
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
            <Suspense fallback={<FileSurfaceLoading className="flex-1" />}>
              <FileBrowserPanel
                environmentId={props.environmentId}
                cwd={props.cwd}
                projectName={props.projectName}
                selectedPath={selection.path}
                selectedPathRevealId={selection.revealId}
                onOpenFile={openFile}
                workspaceMutationId={revision}
              />
            </Suspense>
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
          {threadRef !== null && props.openPath !== null ? (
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
