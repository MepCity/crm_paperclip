/** Opens the print window of the browser's own PDF viewer. */
export function printFile(file: File): void {
  const url = URL.createObjectURL(file);
  const frame = document.createElement("iframe");
  // Not `hidden`: a frame that is not laid out has no viewer to print from.
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;visibility:hidden";
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, "_blank", "noopener");
    }
  };
  document.body.append(frame);
  // The print window may stay open for a while and reads the file until then.
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 10 * 60_000);
}
