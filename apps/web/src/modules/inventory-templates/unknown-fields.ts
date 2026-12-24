import { mergeToken } from "@crm/core/mail/merge";
import { useEffect } from "react";

const HIGHLIGHT = "unknown-fields";

/**
 * Colours fields that do not exist in the texts of an element. The words themselves stay
 * untouched, so nothing of the marking can get into the template. A browser without highlights
 * still shows the list of these fields and the red frame of their blocks.
 */
export function useMarkedFields(root: () => HTMLElement | null, unknown: readonly string[]) {
  // Runs after every render: the texts change without React knowing.
  useEffect(() => {
    const element = root();
    if (typeof Highlight !== "function" || !("highlights" in CSS) || !element) return;
    if (unknown.length === 0) {
      CSS.highlights.delete(HIGHLIGHT);
      return;
    }
    const tokens = unknown.map((path) => {
      const [source = "", field = ""] = path.split(".");
      return mergeToken(source, field);
    });
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (const token of tokens)
        for (let at = text.indexOf(token); at >= 0; at = text.indexOf(token, at + token.length)) {
          const range = new Range();
          range.setStart(node, at);
          range.setEnd(node, at + token.length);
          ranges.push(range);
        }
    }
    CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
  });
  useEffect(
    () => () => {
      if ("highlights" in CSS) CSS.highlights.delete(HIGHLIGHT);
    },
    [],
  );
}
