const KEY = "ticket-desk.lastProject";

/** The last board opened, used to select a project in label settings. */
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
    // Storage can be unavailable in private mode.
  }
}
