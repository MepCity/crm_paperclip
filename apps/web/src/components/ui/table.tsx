import { Children, type ReactNode } from "react";

export function Table({
  children,
  className = "",
  scrollLabel,
  label,
}: {
  children: ReactNode;
  className?: string;
  /** Names the scroll container and lets the keyboard reach it, for a table with no control in it. */
  scrollLabel?: string;
  /** Accessible name of the table itself. */
  label?: string;
}) {
  // Paint containment keeps the scroll container authoritative for its subtree: without it
  // Chromium adds a table's clipped spill to the document, so the page scrolls sideways.
  return (
    <div
      className={`w-full overflow-auto contain-paint ${className}`}
      {...(scrollLabel ? { role: "group", tabIndex: 0, "aria-label": scrollLabel } : {})}
    >
      <table className="w-full text-left text-sm" aria-label={label}>
        {children}
      </table>
    </div>
  );
}

export function TableHeader({ children }: { children: ReactNode }) {
  return <thead className="border-b border-border bg-surface-hover">{children}</thead>;
}

export function TableBody({
  children,
  columnCount = 1,
  emptyMessage = "No records to display.",
}: {
  children?: ReactNode;
  columnCount?: number;
  emptyMessage?: string;
}) {
  return (
    <tbody>
      {Children.toArray(children).length > 0 ? (
        children
      ) : (
        <tr>
          <td colSpan={columnCount} className="px-4 py-8 text-center text-text-muted">
            {emptyMessage}
          </td>
        </tr>
      )}
    </tbody>
  );
}

export function TableRow({ children }: { children: ReactNode }) {
  return (
    <tr className="border-b border-border last:border-0 hover:bg-surface-hover/50 transition-colors">
      {children}
    </tr>
  );
}

export function TableHead({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <th scope="col" className={`px-4 py-3 font-semibold text-text-muted ${className}`}>
      {children}
    </th>
  );
}

export function TableCell({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <td className={`px-4 py-3 ${className}`}>{children}</td>;
}
