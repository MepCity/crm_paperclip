import { type FieldDraft, settingsOf } from "./field-draft";

/** How many files an image or file field takes; nothing for the other types. */
export function MaxFilesSelect({
  draft,
  onChange,
  text,
}: {
  draft: FieldDraft;
  onChange: (change: Partial<FieldDraft>) => void;
  text: (key: string) => string;
}) {
  const most = settingsOf(draft.kind).files;
  if (!most) return null;
  return (
    <label className="block text-sm text-text">
      {text(draft.kind === "imageupload" ? "maxImages" : "maxFiles")}
      <select
        value={draft.maxFiles}
        onChange={(event) => onChange({ maxFiles: event.target.value })}
        className="mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm"
      >
        {Array.from({ length: most }, (_, index) => String(index + 1)).map((count) => (
          <option key={count}>{count}</option>
        ))}
      </select>
      <span className="text-text-muted">
        {text(draft.kind === "imageupload" ? "imageRules" : "fileRules")}
      </span>
    </label>
  );
}
