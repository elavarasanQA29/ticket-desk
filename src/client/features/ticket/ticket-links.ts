import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { projectKeyOf, ticketPath } from "@shared/ticket-keys";
import { projectsQuery } from "@/features/board/queries";
import { markOpenedFromBoard, useProjectKey, useSearch, withSearch } from "@/lib/navigation";

/** Only keys from the organization?s projects become links. */
export function useProjectKeys(): ReadonlySet<string> {
  const projects = useQuery(projectsQuery);
  return useMemo(() => new Set((projects.data ?? []).map((p) => p.key)), [projects.data]);
}

export function useOpenTicketKey() {
  const router = useRouter();
  const search = useSearch();
  const currentProject = useProjectKey();
  return (key: string, newTab = false) => {
    const path = ticketPath(key);
    if (newTab) {
      window.open(path, "_blank", "noopener");
      return;
    }
    markOpenedFromBoard(path);
    router.push(withSearch(path, projectKeyOf(key) === currentProject ? search : ""));
  };
}
