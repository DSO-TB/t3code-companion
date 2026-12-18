import { createFileRoute } from "@tanstack/react-router";

import { CompanionPage, type CompanionSearch } from "../components/companion/CompanionPage";

const SCOPES = new Set(["active", "recent", "all"]);

export const Route = createFileRoute("/_chat/companion")({
  validateSearch: (raw: Record<string, unknown>): CompanionSearch => ({
    project:
      typeof raw.project === "string" && raw.project.trim() ? raw.project.slice(0, 200) : undefined,
    scope:
      typeof raw.scope === "string" && SCOPES.has(raw.scope)
        ? (raw.scope as CompanionSearch["scope"])
        : undefined,
  }),
  component: CompanionRoute,
});

function CompanionRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <CompanionPage
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
