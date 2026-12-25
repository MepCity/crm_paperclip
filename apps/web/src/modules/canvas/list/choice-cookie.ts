export const LIST_CANVAS_COOKIE = "crm_list_canvas";
export const listCanvasPreference = (module: string) => `list.canvas.${module}`;

/** An absent or unrecognized cookie leaves the presentation to the browser. */
export function usesPlainTable(cookie: string | undefined, userId: string, module: string) {
  if (!cookie) return false;
  try {
    const value: unknown = JSON.parse(cookie);
    return Array.isArray(value) && value[0] === userId && !value.includes(module, 1);
  } catch {
    return false;
  }
}
