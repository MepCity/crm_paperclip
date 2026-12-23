import { listMemberIds, type OrgContext, readBoundedBody } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { errorText, isAppError, ValidationError } from "@crm/core/errors";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { parseRaised, type RecordKey, SIGNAL_LIMITS } from "@crm/core/signals";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";
import { encodeError } from "@/lib/api/wire/errors";
import { getCustomizationCoordinator } from "@/lib/customization";
import { getSignals } from "@/lib/signals";
import { inWords } from "@/server/developer/problems";

/** People a signal can be about; contacts first, because a lead becomes one. */
const PEOPLE = ["Contacts", "Leads"] as const;

/** The person a signal is raised for, among the records that the caller may see. */
async function personOf(
  ctx: OrgContext,
  {
    id,
    email,
    module,
  }: { id?: string | undefined; email?: string | undefined; module?: string | undefined },
): Promise<RecordKey> {
  const records = createFixtureRecordService(ctx, {
    schema: getCustomizationCoordinator(),
    access: () => getAccessSnapshot(ctx),
    listMemberIds: () => listMemberIds(ctx.orgId),
  });
  for (const name of PEOPLE) {
    if (module && module !== name) continue;
    try {
      const found = id
        ? [await records.get(name, id)]
        : await records.readAll(name, {
            filters: { field: "Email", comparator: "equal", value: email ?? "" },
            fields: ["Email", ...(name === "Leads" ? ["Converted__s"] : [])],
          });
      const open = found.filter(({ fields }) => fields.Converted__s !== true);
      // The newest one, if several people share the address.
      const person = open.at(-1);
      if (person) return { module: name, id: person.id };
    } catch (error) {
      // A module or an address that is hidden from the caller counts as nobody.
      if (!isAppError(error)) throw error;
    }
  }
  throw new ValidationError({
    [id ? "id" : "email"]: [
      errorText("signalPerson", "There is no lead or contact with this value."),
    ],
  });
}

/** Raises one signal as the REST API of the reference describes it; for functions too. */
export async function raiseSignal(ctx: OrgContext, raw: unknown): Promise<{ id: string }> {
  const { id, email } = (raw ?? {}) as { id?: unknown; email?: unknown };
  if (Boolean(id) === Boolean(email))
    throw new ValidationError({
      email: [errorText("signalTarget", "Send either the email or the id of the person.")],
    });
  const input = await inWords((async () => parseRaised(raw))());
  return getSignals().raiseCustom(ctx.orgId, input, await personOf(ctx, input));
}

/** Each signal has an answer of its own; one that is refused does not hold the others back. */
export async function raiseSignals(ctx: OrgContext, request: Request): Promise<Response> {
  let items: unknown;
  try {
    items = (
      JSON.parse((await readBoundedBody(request, 1_000_000)) ?? "") as { signals?: unknown } | null
    )?.signals;
  } catch {
    items = undefined;
  }
  if (!Array.isArray(items) || !items.length || items.length > SIGNAL_LIMITS.perRequest)
    throw new ValidationError({
      signals: [
        errorText(
          "signalsBody",
          `Send 1 to ${SIGNAL_LIMITS.perRequest} signals in the list "signals".`,
          { max: SIGNAL_LIMITS.perRequest },
        ),
      ],
    });
  const localizer = errorLocalizer(await errorLanguage(ctx.userId));
  const answers = [];
  for (const item of items)
    try {
      const { id } = await raiseSignal(ctx, item);
      answers.push({
        code: "SUCCESS",
        details: { id },
        message: "signal raised",
        status: "success",
      });
    } catch (error) {
      if (!isAppError(error)) console.error("A signal could not be raised", error);
      answers.push(encodeError(error, localizer).body);
    }
  const good = answers.filter(({ status }) => status === "success").length;
  return Response.json(
    { signals: answers },
    {
      status: good === answers.length ? 201 : good ? 207 : 400,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
