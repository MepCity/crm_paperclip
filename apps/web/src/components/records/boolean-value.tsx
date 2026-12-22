/** A stored checkbox value, shown as a read-only checkbox; a never-set value is unchecked. */
export function BooleanValue({ label, value }: { label: string; value: unknown }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={value === true}
      readOnly
      disabled
      className="h-(--size-checkbox) w-(--size-checkbox) align-middle accent-primary"
    />
  );
}
