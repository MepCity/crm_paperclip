import type { OrgContext } from "@crm/core";
import {
  addressesOf,
  isOut,
  type OptOutMode,
  recordsWithAddress,
  removeOptOuts,
  storedOptOuts,
  storeOptOut,
} from "@crm/core/mail/opt-out";
import type { RecordWriteObserver } from "@crm/core/records/write-observer";
import { automationRecords } from "@/server/automation/records";

const writer = (ctx: OrgContext) =>
  automationRecords(ctx, { name: "Unsubscribe link", step: "mail:opt-out" });

/** One record that cannot be written now, such as one that waits for approval, stops no other. */
async function mark(
  ctx: OrgContext,
  records: readonly { module: string; id: string }[],
  out: boolean,
  mode: OptOutMode = "manual",
): Promise<void> {
  const service = writer(ctx);
  for (const { module, id } of records)
    try {
      await service.update(
        module,
        id,
        { Email_Opt_Out: out },
        mode === "link" ? { optOutMode: "Unsubscribe link" } : undefined,
      );
    } catch (error) {
      console.error(`Opt-out not marked on a record of ${module}`, error);
    }
}

/**
 * Takes an address out of the mailings: at once and for good in the list of addresses, which every
 * way of sending asks, and then on each record that has it. Safe to repeat.
 */
export async function optOut(
  ctx: OrgContext,
  address: string,
  linkId: string | null,
): Promise<void> {
  await storeOptOut(ctx, address, "link", linkId);
  const records = await recordsWithAddress(ctx, [address]);
  await mark(
    ctx,
    records.filter((record) => !record.out),
    true,
    "link",
  );
}

/**
 * The mark belongs to the address, not to one record: whoever sets or clears it on a record does
 * so for all records with that address, and a new record of somebody who is out gets it at once.
 */
export function optOutWriteObserver(ctx: OrgContext): RecordWriteObserver {
  return {
    assertEditable: async () => {},
    async afterWrite({ module, record, previous }) {
      const addresses = addressesOf(record.fields);
      if (!addresses.length) return;
      const out = isOut(record.fields);
      if (previous && isOut(previous.fields) && !out) {
        await removeOptOuts(ctx, addresses);
        const others = await recordsWithAddress(ctx, addresses);
        await mark(
          ctx,
          others.filter((other) => other.out),
          false,
        );
        return;
      }
      if (out) {
        if (previous && isOut(previous.fields)) return;
        const others = await recordsWithAddress(ctx, addresses);
        await mark(
          ctx,
          others.filter((other) => !other.out),
          true,
        );
        return;
      }
      const known = new Set(previous ? addressesOf(previous.fields) : []);
      const fresh = addresses.filter((address) => !known.has(address));
      if (!fresh.length) return;
      const [mode] = (await storedOptOuts(ctx, fresh)).values();
      const self = (await recordsWithAddress(ctx, fresh)).filter(
        (one) => one.module === module && one.id === record.id && !one.out,
      );
      if (mode) await mark(ctx, self, true, mode);
    },
  };
}
