import { catalogueNameOf } from "../access/catalogue";
import type { WayOut } from "../access/channel";
import type { AccessSnapshot } from "../access/types";
import type { FieldValue } from "../records/contract";
import {
  exitRule,
  type FieldMask,
  type MaskExit,
  type MaskingSettings,
  maskValue,
  tellingFields,
} from "./model";

const EXIT_OF: Readonly<Record<WayOut, MaskExit>> = {
  api: "api",
  export: "export",
  functions: "thirdParty",
  external: "thirdParty",
};

const NONE: ReadonlyMap<string, FieldMask> = new Map();

type Masks = Pick<AccessSnapshot, "masks" | "withheld">;

/**
 * The masks a person meets on these ways, none being the screens of the application. A field that
 * is hidden from them stays hidden: a mask would tell that there is a value.
 */
export function masksFor(
  viewer: Pick<AccessSnapshot, "profileId" | "profileKind" | "fieldAccess" | "withheld">,
  { fields, exits }: MaskingSettings,
  ways: Iterable<WayOut> = [],
): Masks {
  const rule = exitRule(
    exits,
    [...ways].map((way) => EXIT_OF[way]),
  );
  if (rule === "unmasked") return {};
  const masks = new Map<string, Map<string, FieldMask>>();
  const withheld = new Map(viewer.withheld);
  const withhold = (module: string, names: readonly string[]) =>
    withheld.set(module, new Set([...(withheld.get(module) ?? []), ...names]));
  const withholdTelling = (module: string, field: string) => {
    for (const [other, name] of tellingFields(module, field))
      withhold(catalogueNameOf(other), [name]);
  };
  for (const [name, rules] of Object.entries(fields)) {
    const module = catalogueNameOf(name);
    if (rule === "restrict") {
      withhold(module, Object.keys(rules));
      for (const field of Object.keys(rules)) withholdTelling(name, field);
      continue;
    }
    const own = new Map<string, FieldMask>();
    for (const [field, { type, style, count, profiles }] of Object.entries(rules)) {
      if (
        withheld.get(module)?.has(field) ||
        (viewer.profileKind !== "administrator" &&
          viewer.fieldAccess.get(module)?.get(field) === "hidden")
      )
        continue;
      const open = rule !== "masked" && profiles.includes(viewer.profileId);
      // Who may see the value gets it outside, where there is no screen to lift a mask on.
      if (rule && open) continue;
      if (!open) withholdTelling(name, field);
      own.set(field, { type, style, count, open, ...(rule ? { outside: true } : {}) });
    }
    if (own.size) masks.set(module, own);
  }
  return {
    ...(masks.size ? { masks } : {}),
    ...(withheld.size ? { withheld } : {}),
  };
}

/** The same rights with the masks of these ways, on top of the ways they were limited to before. */
export function maskedAccess(
  snapshot: AccessSnapshot,
  channels: readonly WayOut[],
): AccessSnapshot {
  if (!snapshot.masking) return snapshot;
  const { masks: _, ...rest } = snapshot;
  const ways = [...new Set([...(snapshot.ways ?? []), ...channels])];
  return { ...rest, ways, ...masksFor(rest, snapshot.masking, ways) };
}

/** The masks of a module that cover its values: all of them, or those the viewer cannot lift. */
export function coveringMasks(
  snapshot: Pick<AccessSnapshot, "masks">,
  module: string,
  /** With the masks the viewer may lift, for screens that offer to. */
  lifted = false,
): ReadonlyMap<string, FieldMask> {
  const masks = snapshot.masks?.get(catalogueNameOf(module));
  if (!masks) return NONE;
  return lifted ? masks : new Map([...masks].filter(([, { open }]) => !open));
}

/** The rights of a screen that shows masks and cannot lift them, such as a timeline. */
export function coveredAccess<Snapshot extends Pick<AccessSnapshot, "masks">>(
  snapshot: Snapshot,
): Snapshot {
  if (!snapshot.masks) return snapshot;
  const masks = new Map(
    [...snapshot.masks].map(([module, own]) => [
      module,
      new Map([...own].map(([name, mask]) => [name, { ...mask, open: false }])),
    ]),
  );
  return { ...snapshot, masks };
}

/** The values with a mask over those that have one. */
export function withMasks<Fields extends Readonly<Record<string, FieldValue>>>(
  fields: Fields,
  masks: ReadonlyMap<string, FieldMask>,
): Fields {
  if (!masks.size) return fields;
  const shown: Record<string, FieldValue> = { ...fields };
  for (const [name, mask] of masks)
    if (Object.hasOwn(shown, name)) shown[name] = maskValue(mask, shown[name] ?? null);
  return shown as Fields;
}
