import { criteriaFields } from "../records/validation-rules";
import {
  type CanvasDefinition,
  type CanvasPart,
  type CanvasRule,
  type CanvasText,
  type ContainerPart,
  childrenOf,
  type EditorDefinition,
  type EditorPart,
  type EditorRule,
  isContainer,
  isSealedRule,
  walkParts,
} from "./model";

/** What one person may see of a module, as far as designs are concerned. */
export interface CanvasReader {
  /** Fields the person may see. */
  readable: ReadonlySet<string>;
  /** Existing fields the person may not see. */
  hidden: ReadonlySet<string>;
  /** Names of the hidden fields in every language. */
  hiddenNames: readonly string[];
  /** Whether the related list may be shown; an unknown list may. */
  opensList: (id: string) => boolean;
}

const plain = (text: string) =>
  text
    .toLocaleLowerCase("tr")
    .replace(/[\s:：*.-]+/g, " ")
    .trim();

/** Whether a text is just the name of a hidden field, such as "Salary:". */
function nameTest({ hiddenNames }: CanvasReader): (text: CanvasText | undefined) => boolean {
  const names = new Set(hiddenNames.map(plain).filter(Boolean));
  return (text) =>
    text !== undefined &&
    names.size > 0 &&
    [text.text, text.tr, text.en].some((value) => value !== undefined && names.has(plain(value)));
}

/** Whether the person may see what the part shows. */
function readablePart(part: CanvasPart, reader: CanvasReader): boolean {
  if (part.type === "field") return reader.readable.has(part.field);
  if (part.type === "related") return reader.opensList(part.list);
  if (part.type === "image" && part.image === "owner") return reader.readable.has("Owner");
  return true;
}
const showsData = (part: CanvasPart) =>
  part.type === "field" || part.type === "related" || part.type === "block";

const readsHidden = (rule: CanvasRule, { hidden }: CanvasReader) =>
  criteriaFields(rule.criteria).some((name) => hidden.has(name));

/**
 * The design as this person may have it. Parts they may not see are gone, and so is a container
 * that lost all its data. A rule on a hidden field is not sent; what it would show or hide is
 * gone for good, so nobody can tell the value from the page.
 */
export function definitionForViewer(
  definition: CanvasDefinition,
  reader: CanvasReader,
): CanvasDefinition {
  const isHiddenName = nameTest(reader);
  const blocked = new Set<string>();
  const rules: CanvasRule[] = [];
  for (const rule of definition.rules) {
    if (!rule.active) continue;
    if (readsHidden(rule, reader)) {
      if (rule.effect.kind !== "style") for (const target of rule.targets) blocked.add(target);
    }
    // A condition on a field that no longer exists is ignored.
    else if (criteriaFields(rule.criteria).every((name) => reader.readable.has(name)))
      rules.push(rule);
  }

  const { root, nodes } = prune(definition, (part) => {
    if (blocked.has(part.id) || !readablePart(part, reader)) return null;
    if (part.type === "text" && isHiddenName(part.content)) return null;
    if (part.type === "tab" && isHiddenName(part.title)) return null;
    const { name: _name, ...shown } = part;
    const clean = shown as CanvasPart;
    if ("caption" in clean && isHiddenName(clean.caption)) delete clean.caption;
    if (clean.type !== "tab" && "title" in clean && isHiddenName(clean.title)) delete clean.title;
    return clean;
  });
  return {
    version: 1,
    page: definition.page,
    root,
    nodes,
    rules: rules.flatMap((rule) => {
      const targets = rule.targets.filter((target) => nodes[target]);
      return targets.length ? [{ ...rule, name: "-", targets }] : [];
    }),
  };
}

/**
 * The tree without the parts `shown` answers null for. A container that lost parts and shows no
 * data any more goes with them: its title and texts were about what is gone.
 */
export function prune(
  definition: Pick<CanvasDefinition, "root" | "nodes">,
  shown: (part: CanvasPart) => CanvasPart | null,
): { root: string[]; nodes: Record<string, CanvasPart> } {
  const nodes: Record<string, CanvasPart> = {};
  const remove = (id: string) => {
    for (const child of childrenOf(nodes[id])) remove(child);
    delete nodes[id];
  };
  const gone = { kept: false, lost: true, data: false };
  const keep = (id: string): typeof gone => {
    const stored = definition.nodes[id];
    const part = stored ? shown(stored) : null;
    if (!part) return gone;
    if (!isContainer(part)) {
      nodes[id] = part;
      return { kept: true, lost: false, data: showsData(part) };
    }
    const below = part.children.map((child) => ({ child, ...keep(child) }));
    const lost = below.some((item) => item.lost);
    const data = below.some((item) => item.data);
    if (lost && !data) {
      for (const { child } of below) remove(child);
      return gone;
    }
    nodes[id] = {
      ...part,
      children: below.filter((item) => item.kept).map((item) => item.child),
    } as ContainerPart;
    return { kept: true, lost, data };
  };
  return { root: definition.root.filter((id) => keep(id).kept), nodes };
}

/** The design as an editor may have it: what they may not see, or what is gone, is sealed. */
export function definitionForEditor(
  definition: CanvasDefinition,
  reader: CanvasReader,
): EditorDefinition {
  const isHiddenName = nameTest(reader);
  const nodes: Record<string, EditorPart> = {};
  for (const [id, part] of Object.entries(definition.nodes))
    nodes[id] =
      readablePart(part, reader) && !(part.type === "text" && isHiddenName(part.content))
        ? part
        : { id, type: "sealed", ...(part.style ? { style: part.style } : {}) };
  return {
    ...definition,
    nodes,
    rules: definition.rules.map(
      (rule): EditorRule =>
        criteriaFields(rule.criteria).every((name) => reader.readable.has(name))
          ? rule
          : { id: rule.id, sealed: true },
    ),
  };
}

/** Puts the stored parts back in place of sealed ones; a sealed part nobody knows is dropped. */
export function unseal(
  definition: EditorDefinition,
  stored: CanvasDefinition | null,
): CanvasDefinition {
  const nodes: Record<string, CanvasPart> = {};
  const lost = new Set<string>();
  for (const [id, part] of Object.entries(definition.nodes)) {
    const original = stored?.nodes[id];
    if (part.type !== "sealed") nodes[id] = part;
    else if (original && !isContainer(original)) nodes[id] = original;
    else lost.add(id);
  }
  const kept = (ids: readonly string[]) => ids.filter((id) => !lost.has(id));
  if (lost.size)
    for (const [id, part] of Object.entries(nodes))
      if (isContainer(part)) nodes[id] = { ...part, children: kept(part.children) };
  return {
    ...definition,
    root: kept(definition.root),
    nodes,
    rules: definition.rules.flatMap((rule) => {
      const original = isSealedRule(rule)
        ? stored?.rules.find((candidate) => candidate.id === rule.id)
        : rule;
      return original
        ? [{ ...original, targets: original.targets.filter((target) => nodes[target]) }]
        : [];
    }),
  };
}

/** Fields a list has to load to draw the design and to answer its rules. */
export function fieldsOf(definition: CanvasDefinition): string[] {
  const names = new Set<string>();
  walkParts(definition, (part) => {
    if (part.type === "field") names.add(part.field);
    if (part.type === "image" && part.image === "owner") names.add("Owner");
  });
  for (const rule of definition.rules)
    for (const name of criteriaFields(rule.criteria)) names.add(name);
  return [...names];
}
