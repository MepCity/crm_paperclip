"use client";

import { useContext } from "react";
import { PrintTableTitle } from "@/lib/records/print-content";

export function PrintedRelatedHeading({ columns }: { columns: number }) {
  const title = useContext(PrintTableTitle);
  return title ? (
    <tr className="canvas-print-table-title">
      <th colSpan={Math.max(1, columns)}>{title}</th>
    </tr>
  ) : null;
}
