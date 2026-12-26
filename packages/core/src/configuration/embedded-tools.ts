import type { StoredBlueprint } from "../blueprints/model";
import { ConflictError, errorText, ForbiddenError } from "../errors";
import { isFunctionAdmin } from "../functions";
import type { OrgContext } from "../tenancy/types";
import { screenItems, type WizardDefinition } from "../wizards/model";
import { canonical, type Item, type Items, itemId } from "./items";
import type { Json } from "./marks";

function placed(item: Item): readonly string[] {
  if (item.kind === "wizard") {
    return wizardScreens(item)
      .flatMap(screenItems)
      .flatMap((element) => (element.kind === "widget" ? [element.widgetId] : []));
  }
  if (item.kind === "blueprint") {
    const { removed, draft, published } = item.value.entry as unknown as StoredBlueprint;
    if (removed) return [];
    return [...(draft?.transitions ?? []), ...(published?.transitions ?? [])].flatMap(
      ({ during }) =>
        during.flatMap((element) => (element.kind === "widget" ? [element.widget] : [])),
    );
  }
  return [];
}

/** A deployment can change a widget while production has added a placement since the copy. */
export function assertWidgetPlacements(
  current: Items,
  put: readonly Item[],
  remove: readonly Item[],
): void {
  const after = new Map(current);
  for (const item of remove) after.delete(itemId(item));
  for (const item of put) after.set(itemId(item), item);
  const touched = new Set([...put, ...remove].map(itemId));
  for (const [id, item] of after) {
    for (const widget of placed(item)) {
      const target = `widget/${widget}`;
      if (!touched.has(id) && !touched.has(target)) continue;
      const row = after.get(target)?.value.row as { type?: string } | undefined;
      if (row?.type !== item.kind)
        throw new ConflictError(
          errorText("widgetUsed", `This widget is in use: ${item.name}.`, {
            names: item.name,
          }),
        );
    }
  }
}

const wizardScreens = (item: Item | undefined) =>
  (item?.value.row as unknown as { definition?: WizardDefinition } | undefined)?.definition
    ?.screens ?? [];

function protectedChoices(item: Item | undefined): Set<string> {
  return new Set(
    wizardScreens(item).flatMap((screen) => [
      ...screenItems(screen).flatMap((element) =>
        element.kind === "query" ? [canonical(element as Json)] : [],
      ),
      ...screen.buttons.flatMap(({ id, functionCall, customActions = [] }) => [
        ...(functionCall ? [canonical([id, "button", functionCall] as Json)] : []),
        ...customActions.map((call) => canonical([id, "afterSave", call] as Json)),
      ]),
    ]),
  );
}

/** Moving a definition cannot grant a permission that the wizard editor would refuse. */
export async function assertWizardToolChoices(
  ctx: OrgContext,
  current: Items,
  put: readonly Item[],
): Promise<void> {
  const changed = put.some((item) => {
    if (item.kind !== "wizard") return false;
    const before = protectedChoices(current.get(itemId(item)));
    return [...protectedChoices(item)].some((choice) => !before.has(choice));
  });
  if (changed && !(await isFunctionAdmin(ctx)))
    throw new ForbiddenError(undefined, "permission_denied");
}
