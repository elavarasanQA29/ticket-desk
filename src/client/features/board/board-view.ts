export type BoardView = "board" | "list";

const KEY = "ticket-desk.boardView";

export const isBoardView = (value: string | null): value is BoardView =>
  value === "board" || value === "list";

/** The view (Board or List) picked last in this browser. */
export function readBoardView(): BoardView {
  try {
    return localStorage.getItem(KEY) === "list" ? "list" : "board";
  } catch {
    return "board";
  }
}

export function rememberBoardView(view: BoardView) {
  try {
    localStorage.setItem(KEY, view);
  } catch {
    // Storage can be unavailable (private mode); the URL still holds the choice.
  }
}
