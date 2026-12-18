import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  type NavigateOptions,
  RouterContextProvider,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { OwnerWindowContext } from "../../lib/ownerWindow";
import type { AppRouter } from "../../router";
import { useThreadShell } from "../../state/entities";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { PortalContainerContext } from "../ui/portal-container";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { CompanionView } from "./CompanionView";
import {
  type CompanionWindow,
  closeCompanionWindow,
  openCompanionWindow,
  readCompanionAutoOpen,
  useCompanionWindowStore,
} from "./companionWindowStore";

/**
 * The router as the companion window uses it. Going somewhere from the companion, such as opening
 * a thread, happens in the main window, which comes to the front.
 */
function createCompanionRouter(router: AppRouter): AppRouter {
  const navigate = (options: NavigateOptions) => {
    void window.desktopBridge?.revealWindow();
    return router.navigate(options);
  };
  return Object.create(router, { navigate: { value: navigate } });
}

/** The thread the main window shows, as "environment\0thread", or null on any other page. */
function useMainWindowThreadKey(): string | null {
  return useRouterState({
    select: (state) => {
      const params = state.matches.at(-1)?.params as
        | Partial<Record<"environmentId" | "threadId", string>>
        | undefined;
      return params?.environmentId && params.threadId
        ? `${params.environmentId}\u0000${params.threadId}`
        : null;
    },
  });
}

function CompanionWindowContent({ companion }: { readonly companion: CompanionWindow }) {
  const gt = useGT();
  const router = useRouter();
  const [companionRouter] = useState(() => createCompanionRouter(router));
  const mainThreadKey = useMainWindowThreadKey();
  const [environmentId, threadId] = mainThreadKey?.split("\u0000") ?? [];
  const mainShell = useThreadShell(
    environmentId && threadId
      ? { environmentId: environmentId as EnvironmentId, threadId: threadId as ThreadId }
      : null,
  );

  return createPortal(
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
      {/* React moves a title to the head of the document it is drawn in: the native window's name. */}
      <title>{gt`T3 Companion`}</title>
      <RouterContextProvider router={companionRouter}>
        <OwnerWindowContext value={companion.window}>
          <PortalContainerContext value={companion.popups}>
            <ConfirmDialogHost />
            <SharedTooltipProvider>
              <CompanionView surface="window" mainProjectId={mainShell?.projectId ?? null} />
            </SharedTooltipProvider>
          </PortalContainerContext>
        </OwnerWindowContext>
      </RouterContextProvider>
    </div>,
    companion.root,
  );
}

/** Draws the companion into its desktop window, and opens that window at launch when asked to. */
export function CompanionWindowHost() {
  const companion = useCompanionWindowStore((state) => state.current);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the native companion window once at launch when the user turned that on, and closes it when this host unmounts
  useEffect(() => {
    if (readCompanionAutoOpen()) void openCompanionWindow();
    return closeCompanionWindow;
  }, []);
  return companion === null ? null : <CompanionWindowContent companion={companion} />;
}
