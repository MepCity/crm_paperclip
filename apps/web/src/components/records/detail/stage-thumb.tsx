export function StageThumb({ kind, className }: { kind: "won" | "lost"; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" className={className}>
      <path
        d="M2 7h3v7H2zM6 7l3-6c1 0 2 1 2 2v3h3c1 0 2 1 1.7 2l-1 4c-.2.7-.8 1-1.5 1H6z"
        transform={kind === "lost" ? "translate(0 16) scale(1 -1)" : undefined}
      />
    </svg>
  );
}
