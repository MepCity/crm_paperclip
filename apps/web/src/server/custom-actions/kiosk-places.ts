import type { OrgContext } from "@crm/core";
import { profileChoices } from "@crm/core/access";
import type { CustomButtonInput } from "@crm/core/custom-actions";
import type { Kiosk, KioskPlace, KioskPlaceInput } from "@crm/core/kiosks";
import { getKioskSetup } from "@/lib/kiosks";
import { customButtons, layoutsOf } from "./service";

/**
 * Where a kiosk opens from, for its own page. A kiosk stands on record pages as a custom button of
 * its module, so the kiosk page and the button page show and change the same one.
 */
export async function kioskPlaces(
  ctx: OrgContext,
  { id, module }: Pick<Kiosk, "id" | "module">,
): Promise<KioskPlace[]> {
  const [places, button] = await Promise.all([
    getKioskSetup().places(ctx, id),
    module ? customButtons().ofKiosk(ctx, module, id) : null,
  ]);
  if (!button) return places;
  return places.map((place) =>
    place.kind === "button" && place.target === button.id
      ? { ...place, id: button.id, kind: "record", profileIds: button.profileIds }
      : place,
  );
}

/** Answers the button that was made or changed; a place on the home page has none. */
export async function placeKioskButton(
  ctx: OrgContext,
  kiosk: Kiosk,
  input: KioskPlaceInput,
): Promise<{ id: string; created: boolean } | null> {
  if (input.kind !== "record" || !kiosk.module) {
    await getKioskSetup().place(ctx, kiosk.id, input);
    return null;
  }
  const { module } = kiosk;
  const [before, layouts, profiles] = await Promise.all([
    customButtons().ofKiosk(ctx, module, kiosk.id),
    layoutsOf(ctx.orgId, module),
    profileChoices(ctx),
  ]);
  const living = (before?.layoutIds ?? []).filter((id) => layouts.some((each) => each.id === id));
  const button: CustomButtonInput = {
    name: input.title,
    description: before?.description ?? "",
    action: "kiosk",
    url: "",
    webTabId: null,
    functionId: null,
    functionArguments: [],
    kioskId: kiosk.id,
    encoding: "UTF-8",
    place: "details",
    layoutIds: living.length ? living : layouts.map(({ id }) => id),
    relatedList: null,
    // Administrators see every kiosk.
    profileIds: profiles
      .filter(({ id, kind }) => kind === "administrator" || input.profileIds.includes(id))
      .map(({ id }) => id),
  };
  if (!before) return { id: await customButtons().create(ctx, module, button), created: true };
  await customButtons().update(ctx, module, before.id, before.revision, button);
  return { id: before.id, created: false };
}

/** Answers the name of the button that was deleted, if the place was one. */
export async function unplaceKiosk(
  ctx: OrgContext,
  { id, module }: Pick<Kiosk, "id" | "module">,
  placeId: string,
): Promise<string | null> {
  const button = module ? await customButtons().ofKiosk(ctx, module, id) : null;
  if (module && button?.id === placeId) return customButtons().remove(ctx, module, placeId);
  await getKioskSetup().removePlace(ctx, id, placeId);
  return null;
}
