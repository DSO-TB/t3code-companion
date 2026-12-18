import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { SidebarInset } from "../ui/sidebar";
import { CompanionView } from "./CompanionView";

/** The companion as a page of the main window, at /companion. */
export function CompanionPage() {
  return (
    <SidebarInset
      {...workspaceAreaProps("companion", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <CompanionView surface="page" mainProjectId={null} />
    </SidebarInset>
  );
}
