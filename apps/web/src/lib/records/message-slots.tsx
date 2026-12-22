import { Fragment, type ReactNode } from "react";

/** Placeholder values that keep `{name}` in a translated message, for `renderSlots`. */
export function slotValues(...names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, `{${name}}`]));
}

/**
 * Renders a translated sentence whose `{name}` markers (kept by `slotValues`) are replaced
 * by React nodes, so links or buttons can sit inside one whole-sentence message.
 */
export function renderSlots(message: string, slots: Record<string, ReactNode>): ReactNode {
  const parts = message.split(/\{(\w+)\}/);
  return parts.map((part, index) => {
    const key = `${index}-${part}`;
    if (index % 2 === 1 && Object.hasOwn(slots, part)) {
      return <Fragment key={key}>{slots[part]}</Fragment>;
    }
    return index % 2 === 1 ? `{${part}}` : <Fragment key={key}>{part}</Fragment>;
  });
}
