import { Archive } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

/** `/p/:projectKey/archive` — Done tickets finished more than 14 days ago. */
export const archivePath = (projectKey: string) => `/p/${projectKey}/archive`;

/** Under the Done column: old Done tickets left the board and wait on the Archive page. */
export function ArchiveLink({ projectKey, count }: { projectKey: string; count: number }) {
  return (
    <Button asChild variant="link" size="xs" className="self-start px-1 text-muted-foreground">
      <Link href={archivePath(projectKey)}>
        <Archive aria-hidden />
        View archive ({count})
      </Link>
    </Button>
  );
}
