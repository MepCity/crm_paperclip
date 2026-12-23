import type { CanvasPage, EditorDefinition, EditorPart, EditorRule } from "@crm/core/canvas/model";
import type { CanvasStore } from "../render/store";
import {
  type Clip,
  clip,
  insert,
  type Kind,
  move,
  parentOf,
  remove,
  type Slot,
  siblings,
  slotOf,
} from "./tree";

export interface EditorSnapshot {
  definition: EditorDefinition;
  selected: string | null;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
}
interface Step {
  definition: EditorDefinition;
  selected: string | null;
}
const HISTORY = 200;
/** Changes of the same thing within this time are one step back. */
const TOGETHER_MS = 900;

/** The design somebody works on, with its steps back and forth. Lives outside React. */
export class EditorStore implements CanvasStore {
  private listeners = new Set<() => void>();
  private past: Step[] = [];
  private future: Step[] = [];
  private saved: EditorDefinition;
  private last: { key: string; at: number } | null = null;
  private clipboard: Clip | null = null;
  private snap: EditorSnapshot;

  constructor(
    definition: EditorDefinition,
    readonly kind: Kind,
    /** A new design counts as changed from the start. */
    isNew = false,
    private readonly now: () => number = Date.now,
  ) {
    this.saved = isNew ? { ...definition } : definition;
    this.snap = { definition, selected: null, canUndo: false, canRedo: false, dirty: isNew };
  }

  get = () => this.snap.definition;
  snapshot = () => this.snap;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  /** The tab that holds the chosen part, or was chosen itself. */
  openTab = (group: string): string | null => {
    let at = this.snap.selected;
    while (at) {
      const parent = parentOf(this.snap.definition, at);
      if (parent === group) return at;
      at = parent;
    }
    return null;
  };

  private publish(definition: EditorDefinition, selected: string | null) {
    this.snap = {
      definition,
      selected: selected && definition.nodes[selected] ? selected : null,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      dirty: definition !== this.saved,
    };
    for (const listener of this.listeners) listener();
  }

  private commit(definition: EditorDefinition, selected = this.snap.selected, key?: string) {
    const at = this.now();
    const goesOn = key !== undefined && this.last?.key === key && at - this.last.at < TOGETHER_MS;
    if (!goesOn) {
      this.past.push({ definition: this.snap.definition, selected: this.snap.selected });
      if (this.past.length > HISTORY) this.past.shift();
    }
    this.last = key === undefined ? null : { key, at };
    this.future = [];
    this.publish(definition, selected);
  }

  select(id: string | null) {
    if (id !== this.snap.selected) this.publish(this.snap.definition, id);
  }
  undo() {
    const step = this.past.pop();
    if (!step) return;
    this.future.push({ definition: this.snap.definition, selected: this.snap.selected });
    this.last = null;
    this.publish(step.definition, step.selected);
  }
  redo() {
    const step = this.future.pop();
    if (!step) return;
    this.past.push({ definition: this.snap.definition, selected: this.snap.selected });
    this.last = null;
    this.publish(step.definition, step.selected);
  }
  /** What is stored now is `sent`; anything changed since stays unsaved. */
  markSaved(sent: EditorDefinition) {
    this.saved = sent;
    this.publish(this.snap.definition, this.snap.selected);
  }
  /** Starts over with another definition, as one step that can be taken back. */
  replace(definition: EditorDefinition) {
    this.commit(definition, null);
  }

  insert(source: Clip, slot: Slot): string | null {
    const made = insert(this.snap.definition, this.kind, slot, source);
    if (!made) return null;
    this.commit(made.definition, made.id);
    return made.id;
  }
  move(id: string, slot: Slot): boolean {
    const next = move(this.snap.definition, this.kind, id, slot);
    if (!next) return false;
    this.commit(next, id);
    return true;
  }
  /** One place up or down; at the edge out of its container. */
  step(id: string, by: -1 | 1): boolean {
    const { parent, index } = slotOf(this.snap.definition, id);
    const count = siblings(this.snap.definition, parent).length;
    if (index + by >= 0 && index + by < count)
      return this.move(id, { parent, index: by < 0 ? index - 1 : index + 2 });
    if (parent === null) return false;
    const outer = slotOf(this.snap.definition, parent);
    return this.move(id, { parent: outer.parent, index: by < 0 ? outer.index : outer.index + 1 });
  }
  remove(id: string) {
    const { parent, index } = slotOf(this.snap.definition, id);
    if (index < 0) return;
    const next = remove(this.snap.definition, id);
    const left = siblings(next, parent);
    this.commit(next, left[index] ?? left[index - 1] ?? parent);
  }
  copy(id: string): boolean {
    this.clipboard = clip(this.snap.definition.nodes, id) ?? this.clipboard;
    return this.clipboard !== null;
  }
  get copied(): Clip | null {
    return this.clipboard;
  }
  duplicate(id: string): string | null {
    const source = clip(this.snap.definition.nodes, id);
    const { parent, index } = slotOf(this.snap.definition, id);
    return source && this.insert(source, { parent, index: index + 1 });
  }

  /** Changes some keys of a part; `undefined` takes a key away. */
  patch(id: string, changes: Readonly<Record<string, unknown>>, key?: string) {
    const { definition } = this.snap;
    const part = definition.nodes[id];
    if (!part) return;
    const next = Object.fromEntries(
      Object.entries({ ...part, ...changes }).filter(([, value]) => value !== undefined),
    ) as unknown as EditorPart;
    this.commit(
      { ...definition, nodes: { ...definition.nodes, [id]: next } },
      this.snap.selected,
      key && `${id}:${key}`,
    );
  }
  patchPage(changes: Partial<CanvasPage>, key?: string) {
    const { definition } = this.snap;
    const page = Object.fromEntries(
      Object.entries({ ...definition.page, ...changes }).filter(([, value]) => value !== undefined),
    ) as unknown as CanvasPage;
    this.commit({ ...definition, page }, this.snap.selected, key && `page:${key}`);
  }
  setRules(rules: readonly EditorRule[]) {
    this.commit({ ...this.snap.definition, rules });
  }
}
