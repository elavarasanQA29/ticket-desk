import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ErrorState } from "@/components/error-state";
import { readLastProject } from "@/features/board/last-project";
import { projectsQuery } from "@/features/board/queries";
import { ProjectsRoute } from "@/routes/projects-route";

/** `/` — the board is home: open the last-used project, else the first one. */
export function HomeRoute() {
  const projects = useQuery(projectsQuery);
  const router = useRouter();
  const last = readLastProject();
  const project = projects.data?.find((p) => p.key === last) ?? projects.data?.[0];

  useEffect(() => {
    if (project) router.replace(`/p/${project.key}`);
  }, [project, router]);

  if (projects.isPending) return null;
  if (projects.isError) {
    return (
      <ErrorState
        title="Couldn't load projects"
        error={projects.error}
        onRetry={() => void projects.refetch()}
      />
    );
  }
  if (!project) return <ProjectsRoute />;
  return null;
}
