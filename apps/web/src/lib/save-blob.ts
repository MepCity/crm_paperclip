/** Offers bytes already in memory as a file download. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Large files are still being written when the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
