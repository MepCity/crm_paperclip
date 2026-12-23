const quoted = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/**
 * The page between ours and a packed widget. A widget can move its own frame, and the address it
 * moves to can carry what it has read; only the policy of the page around a frame limits that. Ours
 * shows outside addresses elsewhere, so this one, without any script, allows the widget's folder.
 */
export function widgetShell(address: string, sandbox: string, title: string, language: string) {
  const url = new URL(address, window.location.href);
  const folder = /^\/crm\/v2\.2\/widget_files\/[\w.~-]+\//.exec(url.pathname)?.[0];
  if (!folder) throw new Error("This is no address of a packed widget.");
  const policy = `default-src 'none'; style-src 'unsafe-inline'; frame-src ${url.origin}${folder}`;
  return `<!doctype html><html lang="${quoted(language)}"><head><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${quoted(title)}</title><style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style></head><body><iframe title="${quoted(title)}" src="${quoted(url.href)}" sandbox="${quoted(sandbox)}" referrerpolicy="no-referrer"></iframe></body></html>`;
}
