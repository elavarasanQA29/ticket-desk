"use client";

import type { ReactNode } from "react";
import { BoardRoute } from "@/routes/board-route";

/** The board stays mounted while a ticket opens over it (`children` = the ticket route). */
export default function BoardLayout({ children }: { children: ReactNode }) {
  return <BoardRoute>{children}</BoardRoute>;
}
