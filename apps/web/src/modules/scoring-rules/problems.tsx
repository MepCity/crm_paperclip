/** What the server refused, once per message, in the order of the form. */
export function Problems({
  state,
  place,
}: {
  state: { status: string; message?: string; fieldErrors?: Record<string, string[]> } | null;
  /** Names the part of the form that a field path points at. */
  place?: (path: string) => string | undefined;
}) {
  if (state?.status !== "error") return null;
  const lines = [
    ...new Set(
      Object.entries(state.fieldErrors ?? {}).flatMap(([path, messages]) => {
        const where = place?.(path);
        return messages.map((message) => (where ? `${where}: ${message}` : message));
      }),
    ),
  ];
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length ? (
        <ul>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        state.message
      )}
    </div>
  );
}
