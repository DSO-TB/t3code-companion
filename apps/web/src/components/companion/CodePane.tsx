import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import { FolderGit2Icon } from "lucide-react";
import { Suspense, lazy, useState } from "react";

import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { FileSurfaceLoading } from "../files/fileSurfaceChrome";

const FilePreviewPanel = lazy(() => import("../files/FilePreviewPanel"));

interface FileLocation {
  readonly relativePath: string | null;
  readonly folderTrail: string | undefined;
}

/**
 * T3's own file browser and editor, pointed at one agent's checkout: its worktree when it has
 * one, so switching agents shows the code each one is changing. Comments on a selection go to
 * that agent's composer.
 */
export function CodePane(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string;
  readonly projectName: string;
  readonly projectId: ProjectId;
  readonly agentTitle: string;
  readonly onWorktree: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(props.environmentId))?.availableEditors ?? [];
  const [location, setLocation] = useState<FileLocation>({
    relativePath: null,
    folderTrail: undefined,
  });
  const [revealRequestId, setRevealRequestId] = useState(0);
  const [pendingPaths, setPendingPaths] = useState<ReadonlySet<string>>(() => new Set());

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-muted-foreground text-xs">
        <FolderGit2Icon className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">
          {props.onWorktree ? (
            <T>
              Worktree of{" "}
              <span className="text-foreground">
                <Var>{props.agentTitle}</Var>
              </span>
            </T>
          ) : (
            <T>
              Project files, as{" "}
              <span className="text-foreground">
                <Var>{props.agentTitle}</Var>
              </span>{" "}
              sees them
            </T>
          )}
        </span>
        <span className="ml-auto min-w-0 truncate font-mono">{props.cwd}</span>
      </header>
      <div className="flex min-h-0 flex-1">
        <Suspense fallback={<FileSurfaceLoading className="flex-1" />}>
          <FilePreviewPanel
            environmentId={props.environmentId}
            cwd={props.cwd}
            projectName={props.projectName}
            projectId={props.projectId}
            threadRef={props.threadRef}
            composerDraftTarget={props.threadRef}
            keybindings={keybindings}
            availableEditors={availableEditors}
            openInShortcutEnabled={false}
            relativePath={location.relativePath}
            revealLine={null}
            revealRequestId={revealRequestId}
            onOpenFile={(relativePath) => {
              setLocation({ relativePath, folderTrail: undefined });
              setRevealRequestId((id) => id + 1);
            }}
            onNavigateFolder={(relativePath, folderTrail) =>
              setLocation({ relativePath, folderTrail })
            }
            folderTrail={location.folderTrail}
            onPendingChange={(path, pending) =>
              setPendingPaths((previous) => {
                const next = new Set(previous);
                if (pending) next.add(path);
                else next.delete(path);
                return next;
              })
            }
            selectedFilePending={
              location.relativePath !== null && pendingPaths.has(location.relativePath)
            }
            workspaceMutationId={null}
          />
        </Suspense>
      </div>
    </section>
  );
}
