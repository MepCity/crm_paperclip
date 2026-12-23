import type { EditorDefinition } from "@crm/core/canvas/model";
import type { KeyboardEvent } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { EditorStore } from "./store";
import { slotFor, typeOf } from "./tree";

/** The keys of a designer: choosing, moving, copying and removing parts, and its commands. */
export function useEditorKeys({
  store,
  selected,
  label,
  setSaid,
  save,
  leavePreview,
}: {
  store: EditorStore;
  selected: string | null;
  label: (id: string | null) => string;
  /** Tells what happened to people who do not see it. */
  setSaid: (text: string) => void;
  save: () => void;
  /** Set while the sheet only shows what it would look like. */
  leavePreview: (() => void) | null;
}) {
  const t = useUiTranslations();
  const onKeyDown = (event: KeyboardEvent) => {
    const command = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const act = (work: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      work();
    };
    if (command && key === "z") return act(() => (event.shiftKey ? store.redo() : store.undo()));
    if (command && key === "y") return act(() => store.redo());
    if (command && key === "s") return act(save);
    if (leavePreview) {
      if (key === "escape") act(leavePreview);
      return;
    }
    if (command && key === "v") {
      const source = store.copied;
      const type = source && typeOf(source);
      if (source && type)
        act(() => {
          const slot = slotFor(store.get(), store.kind, type, selected);
          const id = store.insert(source, slot);
          setSaid(t(id ? "canvas.said.pasted" : "canvas.said.refused", { name: label(id) }));
        });
      return;
    }
    if (!selected) {
      const first = store.get().root[0];
      if (first && key.startsWith("arrow")) act(() => store.select(first));
      return;
    }
    if (command && key === "c") return act(() => store.copy(selected));
    if (command && key === "x")
      return act(() => {
        store.copy(selected);
        store.remove(selected);
      });
    if (command && key === "d") return act(() => store.duplicate(selected));
    if (key === "delete" || key === "backspace")
      return act(() => {
        const gone = label(selected);
        store.remove(selected);
        setSaid(t("canvas.said.removed", { name: gone }));
      });
    if (key === "escape") return act(() => store.select(null));
    const by = { arrowup: -1, arrowleft: -1, arrowdown: 1, arrowright: 1 }[key];
    if (!by) return;
    if (event.altKey)
      return act(() => {
        const done = store.step(selected, by < 0 ? -1 : 1);
        setSaid(t(done ? "canvas.said.moved" : "canvas.said.edge", { name: label(selected) }));
      });
    if (!command)
      act(() => {
        const next = neighbour(store.get(), selected, by);
        if (next) store.select(next);
      });
  };
  return {
    onKeyDown,
    /** The commands that count wherever the focus is; a text field keeps its own undo. */
    onWindowKeyDown: (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const typing = (event.target as HTMLElement).matches("input, textarea, select");
      if (key === "s" || (!typing && (key === "z" || key === "y"))) onKeyDown(event);
    },
  };
}

function neighbour(definition: EditorDefinition, id: string, by: number): string | undefined {
  const order: string[] = [];
  const walk = (ids: readonly string[]) => {
    for (const child of ids) {
      order.push(child);
      const part = definition.nodes[child];
      if (part && "children" in part) walk(part.children);
    }
  };
  walk(definition.root);
  return order[order.indexOf(id) + by];
}
