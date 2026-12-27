export const MIN_RAIL_WIDTH = 302;
export const MAX_RAIL_WIDTH = 320;
export const RAIL_WIDTH_PREFERENCE = "shell.railWidth";

export function clampRailWidth(width: number) {
  return Math.min(MAX_RAIL_WIDTH, Math.max(MIN_RAIL_WIDTH, Math.round(width)));
}

// The server cannot read browser storage. Apply the saved width as the rail enters the document.
export const RAIL_WIDTH_SCRIPT = `(() => {
  function restore() {
    const rail = document.querySelector("[data-rail-preference]");
    if (!rail) return false;
    try {
      const width = JSON.parse(localStorage.getItem(rail.dataset.railPreference));
      if (typeof width === "number" && Number.isFinite(width)) {
        rail.style.setProperty("--shell-rail-initial-width",
          Math.min(${MAX_RAIL_WIDTH}, Math.max(${MIN_RAIL_WIDTH}, Math.round(width))) + "px");
      }
    } catch {}
    return true;
  }

  if (!restore()) {
    const observer = new MutationObserver(() => {
      if (restore()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", () => observer.disconnect(), { once: true });
  }
})();`;
