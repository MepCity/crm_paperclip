import type { EditorPart } from "@crm/core/canvas/model";
import type { MessageKey } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";
import type { ModuleFacts } from "../module-facts";
import { textIn } from "../render/view";

type Translate = (key: MessageKey) => string;

/** What a part is called in the layers, the messages and the inspector. */
export function partLabel(
  part: EditorPart,
  facts: ModuleFacts,
  t: Translate,
  language: UiLanguage,
): string {
  if (part.type === "sealed") return t("canvas.parts.sealed");
  if (part.name) return part.name;
  const kind = t(
    part.type === "element" ? `canvas.elements.${part.element.kind}` : `canvas.parts.${part.type}`,
  );
  const named = (name: string | undefined) => (name ? `${kind}: ${name}` : kind);
  switch (part.type) {
    case "field":
      return (
        facts.fields.find((field) => field.apiName === part.field)?.label ??
        t("canvas.editor.goneField")
      );
    case "related":
      return named(facts.lists.find((list) => list.id === part.list)?.label);
    case "button":
      return named(
        part.caption
          ? textIn(part.caption, language)
          : facts.actions.find((action) => action.id === part.action)?.label,
      );
    case "block":
      return t(`canvas.blocks.${part.block}`);
    case "text":
      return named(textIn(part.content, language).slice(0, 30));
    case "section":
    case "tab":
    case "column":
      return named(part.title && textIn(part.title, language).slice(0, 30));
    case "element":
      return named(
        part.element.kind === "button" ? textIn(part.element.label, language) : part.element.key,
      );
    case "box":
      return t(part.direction === "row" ? "canvas.parts.row" : "canvas.parts.stack");
    default:
      return kind;
  }
}
