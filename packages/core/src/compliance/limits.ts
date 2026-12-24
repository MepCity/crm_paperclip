import { catalogueNameOf } from "../access/catalogue";
import type { WayOut } from "../access/channel";
import type { AccessSnapshot } from "../access/types";
import { coveringMasks, maskedAccess, withMasks } from "../masking/access";
import { activeMasking } from "../masking/store";
import type { RecordData } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { withheldHealth } from "./health";
import { withheldFields } from "./model";
import { complianceSettings } from "./settings";
import { heldRecords } from "./standing";

/** A map with the entries of several, each set joined. */
function joined(
  maps: readonly (ReadonlyMap<string, ReadonlySet<string>> | undefined)[],
): Map<string, Set<string>> {
  const all = new Map<string, Set<string>>();
  for (const map of maps)
    for (const [name, values] of map ?? [])
      all.set(name, new Set([...(all.get(name) ?? []), ...values]));
  return all;
}

/**
 * The rights of a person with everything taken out that `channels` may not carry: personal
 * fields, health fields and the records whose processing is stopped. It counts for administrators
 * too: the limit is about the way out, not about the person.
 */
export async function limitedAccess(
  ctx: OrgContext,
  snapshot: AccessSnapshot,
  ...channels: readonly WayOut[]
): Promise<AccessSnapshot> {
  if (!channels.length) return snapshot;
  const settings = await complianceSettings(ctx);
  const personal = new Map(
    settings.modules.flatMap((module) => {
      const fields = channels.flatMap((channel) =>
        channel === "external" ? [] : withheldFields(settings, module, channel),
      );
      return fields.length ? [[catalogueNameOf(module), new Set(fields)] as const] : [];
    }),
  );
  const withheld = joined([
    snapshot.withheld,
    personal,
    await withheldHealth(ctx, new Set(channels)),
  ]);
  const actions = new Set(channels.map((channel) => (channel === "export" ? "export" : "api")));
  const held = joined([
    snapshot.held,
    ...(await Promise.all([...actions].map((action) => heldRecords(ctx, settings, action)))),
  ]);
  const limited =
    withheld.size || held.size
      ? { ...snapshot, ...(withheld.size ? { withheld } : {}), ...(held.size ? { held } : {}) }
      : snapshot;
  return maskedAccess(limited, channels);
}

/** Rights that refuse nothing by themselves, for work that acts for nobody. */
const unlimited = ({ orgId, userId }: OrgContext): AccessSnapshot => ({
  orgId,
  userId,
  version: 0,
  profileId: "",
  profileKind: "administrator",
  // Never read for an administrator.
  permissions: {} as AccessSnapshot["permissions"],
  fieldAccess: new Map(),
  roleId: "",
  ownerLevels: new Map(),
  defaults: new Map(),
  subordinateUserIds: new Set(),
});

/**
 * The values of a record that automated work may hand over: what the settings keep back is left
 * out, with the formulas that would tell it. Null when the record must not be handed over at all.
 */
export async function outgoingFields(
  ctx: OrgContext,
  module: string,
  record: RecordData,
  ...channels: readonly WayOut[]
): Promise<RecordData["fields"] | null> {
  // Work for nobody has nobody's right to lift a mask.
  const masking = await withOrg(ctx, (tx) => activeMasking(tx, ctx.orgId));
  const everything = { ...unlimited(ctx), ...(masking ? { masking } : {}) };
  // Without a way out it is what everybody inside may see.
  const access = maskedAccess(await limitedAccess(ctx, everything, ...channels), []);
  if (access === everything) return record.fields;
  if (access.held?.get(module)?.has(record.id)) return null;
  const { fields } = await createFixtureRecordService(ctx, {
    schema: fixtureSchemaCoordinator(),
    access: async () => access,
  }).getModule(module);
  const known = new Set(fields.map(({ apiName }) => apiName));
  return withMasks(
    Object.fromEntries(Object.entries(record.fields).filter(([name]) => known.has(name))),
    coveringMasks(access, module),
  );
}
