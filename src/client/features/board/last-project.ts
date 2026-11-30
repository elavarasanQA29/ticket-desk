const KEY = "ticket-desk.lastProject";

/** The project key of the board opened last, so `/` can go straight back to it. */
export function readLastProject(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberProject(projectKey: string) {
  try {
    localStorage.setItem(KEY, projectKey);
  } catch {
    // Storage can be unavailable (private mode); `/` then opens the first project.
  }
}
