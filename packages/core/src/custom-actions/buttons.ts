import { sql } from "drizzle-orm";
import { z } from "zod";
import { catalogueNameOf } from "../access/catalogue";
import { throughChannel } from "../access/channel";
import { getAccessSnapshot } from "../access/context";
import { ConflictError, errorText, parseInput, ValidationError } from "../errors";
import type { ButtonResult, ButtonRun } from "../functions";
import type { KioskStart } from "../kiosks";
import { looksMasked } from "../masking/model";
import type { RecordData } from "../records/contract";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  argumentsSchema,
  type ComponentArguments,
  type ComponentVariable,
  missingArguments,
} from "../ui-components/model";
import { type AddressEncoding, addressFields, opensTab } from "./address";
import {
  argumentsInput,
  type ButtonArgument,
  buttonFunctionIds,
  checkFunction,
  startValues,
} from "./arguments";
import {
  BUTTON_PLACES,
  type ButtonPlace,
  LAYOUT_PLACES,
  MAX_BUTTON_NAME,
  MAX_BUTTON_RECORDS,
  MAX_BUTTONS,
  RECORD_PLACES,
} from "./limits";
import {
  type ActionSource,
  type ActionStamp,
  type ActionTarget,
  addressInput,
  assertCustomizer,
  checkAddress,
  checkProfiles,
  encodingInput,
  isUnique,
  listOf,
  lockModule,
  missing,
  moduleReader,
  nameTaken,
  profilesInput,
  resolveAddress,
  stale,
  stampOf,
  uuidArray,
} from "./store";

export interface ButtonSource extends ActionSource {
  /** Ids of the layouts the module has now. */
  layouts(ctx: OrgContext, module: string): Promise<ReadonlySet<string>>;
  /** Ids of all web tabs, for the settings, or of those the reader may open. */
  webTabs(ctx: OrgContext, which: "all" | "own"): Promise<ReadonlySet<string>>;
  /** Published interface components with the variables each asks for. */
  components(ctx: OrgContext): Promise<ReadonlyMap<string, readonly ComponentVariable[]>>;
  /** A record as the reader may see it. Refuses one the reader may not open. */
  record(ctx: OrgContext, module: string, id: string): Promise<RecordData>;
  /** Runs a function with the rights of `ctx`. */
  runFunction(ctx: OrgContext, run: ButtonRun): Promise<ButtonResult>;
  kiosks: {
    /** The kiosks that are switched on. */
    enabled(ctx: OrgContext): Promise<readonly { id: string; module: string | null }[]>;
    /** Notes that the button opens the kiosk and nothing else, in the transaction under way. */
    place(
      ctx: OrgContext,
      kioskId: string,
      button: { id: string; title: string; onRecords: boolean },
    ): Promise<unknown>;
    unplace(ctx: OrgContext, buttonId: string): Promise<void>;
    start(
      ctx: OrgContext,
      buttonId: string,
      record: { module: string; recordId: string } | null,
      fresh: boolean,
    ): Promise<KioskStart>;
  };
}

export interface CustomButtonInput {
  name: string;
  description: string;
  action: "url" | "webTab" | "function" | "kiosk" | "component";
  /** Empty unless the action is "url". */
  url: string;
  webTabId: string | null;
  functionId: string | null;
  /** Where arguments of the function come from; the others start with their defaults. */
  functionArguments: readonly ButtonArgument[];
  kioskId: string | null;
  /** The interface component it opens, and what its variables get. */
  componentId?: string | null;
  componentArguments?: ComponentArguments;
  encoding: AddressEncoding;
  place: ButtonPlace;
  /** Only for the places on a record. */
  layoutIds: readonly string[];
  /** Only for the place in a related list: the list of the record page it stands above. */
  relatedList: string | null;
  profileIds: readonly string[];
}
export interface CustomButton extends CustomButtonInput, ActionStamp {
  id: string;
  module: string;
  revision: number;
}
/** A button as the people who may use it receive it: without its address. */
export interface OfferedButton {
  id: string;
  name: string;
  description: string;
  action: CustomButtonInput["action"];
  place: ButtonPlace;
  relatedList: string | null;
  /** The web tab it opens; null for the other actions. */
  webTabId: string | null;
  /** The interface component it opens in a window over the page. */
  componentId?: string | null;
  /** False when a mail or phone program takes over instead of a new tab. */
  opensTab: boolean;
}
/** What a press that does something here, instead of opening an address, led to. */
export type ButtonOutcome = { result: ButtonResult } | { kiosk: KioskStart };
/** What was on the screen when the button was pressed. */
export type ButtonPress =
  | { recordIds: readonly string[] }
  | { recordId: string | null; form: Readonly<Record<string, unknown>> };

const buttonInput = z.strictObject({
  name: z.string().trim().min(1).max(MAX_BUTTON_NAME),
  description: z.string().trim().max(250),
  action: z.literal("url"),
  url: addressInput,
  webTabId: z
    .any()
    .optional()
    .transform(() => null),
  componentId: z
    .any()
    .optional()
    .transform(() => null),
  componentArguments: z
    .any()
    .optional()
    .transform((): ComponentArguments => ({})),
  functionId: z
    .any()
    .optional()
    .transform(() => null),
  functionArguments: z
    .any()
    .optional()
    .transform((): ButtonArgument[] => []),
  kioskId: z
    .any()
    .optional()
    .transform(() => null),
  encoding: encodingInput,
  place: z.enum(BUTTON_PLACES),
  layoutIds: z.array(z.string().min(1).max(200)).max(200),
  relatedList: z
    .string()
    .regex(/^[\w-]{1,100}$/)
    .nullable(),
  profileIds: profilesInput,
});
/** What belongs to an address is dropped when the button does something else. */
const withoutAddress = buttonInput.extend({
  url: z
    .any()
    .optional()
    .transform(() => ""),
  encoding: z
    .any()
    .optional()
    .transform((): AddressEncoding => "UTF-8"),
});
const inputs = {
  url: buttonInput,
  webTab: withoutAddress.extend({ action: z.literal("webTab"), webTabId: z.uuid() }),
  function: withoutAddress.extend({
    action: z.literal("function"),
    functionId: z.uuid(),
    functionArguments: argumentsInput,
  }),
  kiosk: withoutAddress.extend({ action: z.literal("kiosk"), kioskId: z.uuid() }),
  component: withoutAddress.extend({
    action: z.literal("component"),
    componentId: z.uuid(),
    componentArguments: argumentsSchema,
  }),
};
export const customButtonInputSchema = z.discriminatedUnion("action", [
  inputs.url,
  inputs.webTab,
  inputs.function,
  inputs.kiosk,
  inputs.component,
]);
const isAction = (action: unknown): action is keyof typeof inputs =>
  typeof action === "string" && Object.hasOwn(inputs, action);
const recordId = z.string().min(1).max(100);
const formValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string(), z.number()])).max(1000),
  z.looseObject({ id: recordId }),
]);
const pressInput = z.union([
  z.strictObject({ recordIds: z.array(recordId).max(10_000) }),
  // Values an address cannot carry, such as participants, are left out.
  z.strictObject({
    recordId: recordId.nullable(),
    form: z.record(z.string(), z.unknown()).transform((form) =>
      Object.fromEntries(
        Object.entries(form).flatMap(([field, value]) => {
          const known = formValue.safeParse(value);
          return known.success ? [[field, known.data]] : [];
        }),
      ),
    ),
  }),
]);
const uuid = z.uuid();

const idOf = (value: unknown) => (value === null ? null : String(value));

async function read(tx: Transaction, orgId: string, module: string): Promise<CustomButton[]> {
  const { rows } = await tx.execute(sql`
    SELECT *, to_json(layout_ids) AS layouts FROM custom_buttons
    WHERE organization_id = ${orgId} AND module = ${module} ORDER BY created_at, id`);
  return rows.map((row) => ({
    id: String(row.id),
    module: String(row.module),
    name: String(row.name),
    description: String(row.description),
    action: row.action as CustomButton["action"],
    url: String(row.url),
    webTabId: idOf(row.web_tab_id),
    functionId: idOf(row.function_id),
    functionArguments: row.function_arguments as ButtonArgument[],
    kioskId: idOf(row.kiosk_id),
    componentId: idOf(row.component_id),
    componentArguments: row.component_arguments as ComponentArguments,
    encoding: row.encoding as AddressEncoding,
    place: row.place as ButtonPlace,
    layoutIds: row.layouts as string[],
    relatedList: row.related_list === null ? null : String(row.related_list),
    profileIds: listOf(row.profile_ids),
    revision: Number(row.revision),
    ...stampOf(row),
  }));
}

const textArray = (values: readonly string[]) =>
  values.length
    ? sql`ARRAY[${sql.join(
        values.map((value) => sql`${value}`),
        sql`, `,
      )}]::text[]`
    : sql`'{}'::text[]`;

const invalid = (field: string, key: string, message: string, params?: Record<string, number>) =>
  new ValidationError({ [field]: [errorText(key, message, params)] });

/** The component is there, and every variable that needs a value gets one it can have here. */
async function checkComponent(
  source: ButtonSource,
  ctx: OrgContext,
  module: string,
  { componentId, componentArguments: given = {}, place }: CustomButtonInput,
) {
  const variables = (await source.components(ctx)).get(componentId ?? "");
  if (!variables)
    throw invalid("componentId", "buttonComponent", "This component does not exist any more.");
  if (place === "mass")
    throw invalid("place", "buttonComponentMass", "A component opens for one record at a time.");
  const [without] = missingArguments(variables, given);
  if (without)
    throw new ValidationError({
      componentArguments: [
        errorText("componentArgument", `"${without.label}" needs a value.`, {
          name: without.label,
        }),
      ],
    });
  const used = Object.values(given).flatMap((value) =>
    value.kind === "field" ? [value.field] : [],
  );
  const known = await source.fields(ctx, module);
  const names = used.filter((field) => place === "list" || !known.has(field)).join(", ");
  if (names)
    throw new ValidationError({
      componentArguments: [errorText("addressField", `Unknown field: ${names}`, { names })],
    });
}

/** A kiosk with a module opens on one of its records, one without a module from anywhere. */
async function checkKiosk(
  source: ButtonSource,
  ctx: OrgContext,
  module: string,
  kioskId: string,
  place: ButtonPlace,
) {
  const kiosk = (await source.kiosks.enabled(ctx)).find(({ id }) => id === kioskId);
  if (!kiosk)
    throw invalid(
      "kioskId",
      "buttonKiosk",
      "This kiosk is switched off or does not exist any more.",
    );
  if (kiosk.module && kiosk.module !== module)
    throw invalid("kioskId", "buttonKioskModule", "This kiosk works on records of another module.");
  if (kiosk.module && !RECORD_PLACES.includes(place))
    throw invalid(
      "kioskId",
      "buttonKioskPlace",
      "This kiosk works on one record, so its button cannot stand here.",
    );
}

/** What the place needs must be there, and what does not belong to it is dropped. */
async function checked(
  source: ButtonSource,
  ctx: OrgContext,
  module: string,
  input: CustomButtonInput,
) {
  const button: CustomButtonInput = parseInput(
    inputs[isAction(input.action) ? input.action : "url"],
    input,
  );
  if (button.action === "url") await checkAddress(source, ctx, module, button.url);
  if (button.action === "component") await checkComponent(source, ctx, module, button);
  if (button.webTabId && !(await source.webTabs(ctx, "all")).has(button.webTabId))
    throw invalid("webTabId", "buttonWebTab", "This web tab does not exist any more.");
  if (button.kioskId) await checkKiosk(source, ctx, module, button.kioskId, button.place);
  const onLayout = LAYOUT_PLACES.includes(button.place);
  if (onLayout) {
    const known = await source.layouts(ctx, module);
    if (!button.layoutIds.length || button.layoutIds.some((id) => !known.has(id)))
      throw invalid("layoutIds", "buttonLayout", "Select at least one layout of this module.");
  }
  if (button.place === "related" && !button.relatedList)
    throw invalid("relatedList", "buttonRelatedList", "Select a related list.");
  if (button.place === "list" && addressFields(button.url).length)
    throw invalid(
      "url",
      "buttonNoRecord",
      "A button of the utility menu belongs to no record, so its address cannot contain fields.",
    );
  return {
    ...button,
    layoutIds: onLayout ? button.layoutIds : [],
    relatedList: button.place === "related" ? button.relatedList : null,
  };
}

/** The record as the page showed it: stored values under those of the form. */
async function recordsOf(
  source: ButtonSource,
  ctx: OrgContext,
  module: string,
  target: ActionTarget | null,
): Promise<{ id: string | null; fields: Readonly<Record<string, unknown>> }[]> {
  if (!target) return [];
  if ("recordIds" in target)
    return Promise.all(target.recordIds.map((id) => source.record(ctx, module, id)));
  const stored = target.recordId ? await source.record(ctx, module, target.recordId) : null;
  // The form shows more than the function may get.
  const { withheld, masks, masking } = await getAccessSnapshot(ctx);
  const own = catalogueNameOf(module);
  const form = Object.entries(target.form).filter(([name, value]) => {
    const rule = masking?.fields[module]?.[name];
    return (
      !withheld?.get(own)?.has(name) &&
      !masks?.get(own)?.has(name) &&
      !(rule && looksMasked(rule.type, value))
    );
  });
  return [{ id: stored?.id ?? null, fields: { ...stored?.fields, ...Object.fromEntries(form) } }];
}

/** The records or form values the place of the button works with. */
function targetOf(place: ButtonPlace, press: ButtonPress): ActionTarget | null {
  const wrong = () =>
    new ValidationError({}, errorText("buttonRecord", "This button needs a record."));
  if (place === "list") return null;
  if (place === "create" || place === "edit") {
    if (!("form" in press) || (press.recordId === null) !== (place === "create")) throw wrong();
    return press;
  }
  if (!("recordIds" in press)) throw wrong();
  const recordIds = [...new Set(press.recordIds)];
  if (!recordIds.length || (place !== "mass" && recordIds.length > 1)) throw wrong();
  if (recordIds.length > MAX_BUTTON_RECORDS)
    throw new ValidationError(
      {},
      errorText(
        "buttonRecords",
        `This button works with at most ${MAX_BUTTON_RECORDS} selected records.`,
        { max: MAX_BUTTON_RECORDS },
      ),
    );
  return { recordIds };
}

export function createCustomButtonService(source: ButtonSource) {
  const usable = async (ctx: OrgContext, module: string) => {
    const { profileId } = await moduleReader(ctx, module);
    const buttons = (await withOrg(ctx, (tx) => read(tx, ctx.orgId, module))).filter((button) =>
      button.profileIds.includes(profileId),
    );
    const none: ReadonlySet<string> = new Set();
    const [layouts, tabs, functions, kiosks, components] = await Promise.all([
      buttons.some(({ place }) => LAYOUT_PLACES.includes(place))
        ? source.layouts(ctx, module)
        : none,
      buttons.some(({ webTabId }) => webTabId) ? source.webTabs(ctx, "own") : none,
      buttons.some(({ functionId }) => functionId) ? buttonFunctionIds(ctx) : none,
      buttons.some(({ kioskId }) => kioskId)
        ? source.kiosks.enabled(ctx).then((list) => new Set(list.map(({ id }) => id)))
        : none,
      buttons.some(({ componentId }) => componentId)
        ? source.components(ctx)
        : new Map<string, unknown>(),
    ]);
    return buttons.filter(
      ({ place, layoutIds, webTabId, functionId, kioskId, componentId }) =>
        (!LAYOUT_PLACES.includes(place) || layoutIds.some((id) => layouts.has(id))) &&
        (webTabId === null || tabs.has(webTabId)) &&
        (functionId === null || functions.has(functionId)) &&
        (kioskId === null || kiosks.has(kioskId)) &&
        (!componentId || components.has(componentId)),
    );
  };
  const keepWebTab = async (tx: Transaction, ctx: OrgContext, id: string | null) => {
    if (!id) return;
    const { rows } =
      await tx.execute(sql`SELECT id FROM web_tabs WHERE organization_id = ${ctx.orgId}
      AND id = ${id} FOR KEY SHARE`);
    if (!rows.length)
      throw invalid("webTabId", "buttonWebTab", "This web tab does not exist any more.");
  };
  const placeKiosk = async (ctx: OrgContext, id: string, button: CustomButtonInput) => {
    if (button.kioskId)
      await source.kiosks.place(ctx, button.kioskId, {
        id,
        title: button.name,
        onRecords: button.place === "details",
      });
  };
  return {
    /** Every button of the module, for the settings. */
    async list(ctx: OrgContext, module: string): Promise<CustomButton[]> {
      await assertCustomizer(ctx, module);
      return withOrg(ctx, (tx) => read(tx, ctx.orgId, module));
    },

    async create(ctx: OrgContext, module: string, input: CustomButtonInput): Promise<string> {
      await assertCustomizer(ctx, module);
      const button = await checked(source, ctx, module, input);
      return withOrg(ctx, async (tx) => {
        await lockModule(tx, "custom_buttons", ctx.orgId, module);
        await checkProfiles(tx, ctx.orgId, button.profileIds);
        if ((await read(tx, ctx.orgId, module)).length >= MAX_BUTTONS) {
          const text = errorText(
            "buttonLimit",
            `A module can have at most ${MAX_BUTTONS} buttons.`,
            { max: MAX_BUTTONS },
          );
          throw new ValidationError({}, text, "limit");
        }
        await keepWebTab(tx, ctx, button.webTabId);
        if (button.functionId) await checkFunction(tx, ctx, source, module, button, null);
        const { rows } = await tx.execute(sql`
          INSERT INTO custom_buttons (organization_id, module, name, description, action, url,
            web_tab_id, function_id, function_arguments, kiosk_id, component_id, component_arguments, encoding, place, layout_ids, related_list, profile_ids, created_by, updated_by)
          VALUES (${ctx.orgId}, ${module}, ${button.name}, ${button.description},
            ${button.action}, ${button.url}, ${button.webTabId}, ${button.functionId},
            ${JSON.stringify(button.functionArguments)}::jsonb, ${button.kioskId},
            ${button.componentId}, ${JSON.stringify(button.componentArguments ?? {})}::jsonb,
            ${button.encoding}, ${button.place},
            ${textArray(button.layoutIds)}, ${button.relatedList},
            ${uuidArray(button.profileIds)}, ${ctx.userId}, ${ctx.userId})
          RETURNING id`);
        const id = String(rows[0]?.id);
        await placeKiosk(ctx, id, button);
        return id;
      }).catch((error) => {
        throw isUnique(error) ? nameTaken() : error;
      });
    },

    /** `revision` is the one the form was opened with. */
    async update(
      ctx: OrgContext,
      module: string,
      id: string,
      revision: number,
      input: CustomButtonInput,
    ): Promise<void> {
      await assertCustomizer(ctx, module);
      const buttonId = parseInput(uuid, id);
      const button = await checked(source, ctx, module, input);
      await withOrg(ctx, async (tx) => {
        await checkProfiles(tx, ctx.orgId, button.profileIds);
        const before = (await read(tx, ctx.orgId, module)).find((row) => row.id === buttonId);
        if (!before) throw missing();
        await keepWebTab(tx, ctx, button.webTabId);
        if (button.functionId) await checkFunction(tx, ctx, source, module, button, before);
        const { rowCount } = await tx.execute(sql`
          UPDATE custom_buttons SET name = ${button.name}, description = ${button.description},
            action = ${button.action}, url = ${button.url},
            web_tab_id = ${button.webTabId}, function_id = ${button.functionId},
            function_arguments = ${JSON.stringify(button.functionArguments)}::jsonb,
            kiosk_id = ${button.kioskId}, component_id = ${button.componentId},
            component_arguments = ${JSON.stringify(button.componentArguments ?? {})}::jsonb,
            encoding = ${button.encoding},
            place = ${button.place}, layout_ids = ${textArray(button.layoutIds)},
            related_list = ${button.relatedList},
            profile_ids = ${uuidArray(button.profileIds)}, updated_by = ${ctx.userId},
            updated_at = now(), revision = revision + 1
          WHERE organization_id = ${ctx.orgId} AND module = ${module} AND id = ${buttonId}
            AND revision = ${revision}`);
        if (!rowCount) throw new ConflictError(stale());
        if (before.kioskId && before.kioskId !== button.kioskId)
          await source.kiosks.unplace(ctx, buttonId);
        await placeKiosk(ctx, buttonId, button);
      }).catch((error) => {
        throw isUnique(error) ? nameTaken() : error;
      });
    },

    /** Answers the name of the deleted button. */
    async remove(ctx: OrgContext, module: string, id: string): Promise<string> {
      await assertCustomizer(ctx, module);
      const buttonId = parseInput(uuid, id);
      return withOrg(ctx, async (tx) => {
        const { rows } = await tx.execute(sql`
          DELETE FROM custom_buttons
          WHERE organization_id = ${ctx.orgId} AND module = ${module} AND id = ${buttonId}
          RETURNING name, kiosk_id`);
        if (!rows[0]) throw missing();
        if (rows[0].kiosk_id) await source.kiosks.unplace(ctx, buttonId);
        return String(rows[0].name);
      });
    },

    /** The buttons the reader's profile may use, for every place of the module. */
    async offered(ctx: OrgContext, module: string): Promise<OfferedButton[]> {
      return (await usable(ctx, module)).map((button) => ({
        id: button.id,
        name: button.name,
        description: button.description,
        action: button.action,
        place: button.place,
        relatedList: button.relatedList,
        webTabId: button.webTabId,
        componentId: button.componentId,
        opensTab: !button.componentId && opensTab(button.url),
      }));
    },

    /** The address of a button for what was on the screen. */
    async open(ctx: OrgContext, module: string, id: string, press: ButtonPress): Promise<string> {
      const button = (await usable(ctx, module)).find((row) => row.id === id);
      // A web tab fills in its own address when it is opened; the others have none.
      if (button?.action !== "url") throw missing();
      const target = targetOf(button.place, parseInput(pressInput, press));
      return resolveAddress(source, ctx, module, button, target);
    },

    /** The component behind a button this person may press; null when there is none. */
    async componentOf(ctx: OrgContext, module: string, id: string): Promise<string | null> {
      return (await usable(ctx, module)).find((row) => row.id === id)?.componentId ?? null;
    },

    /** The component of a button with the texts of its variables for what was on the screen. */
    async openComponent(ctx: OrgContext, module: string, id: string, press: ButtonPress) {
      const button = (await usable(ctx, module)).find((row) => row.id === id);
      if (!button?.componentId) throw missing();
      const target = targetOf(button.place, parseInput(pressInput, press));
      const values = Object.entries(button.componentArguments ?? {});
      const used = values.flatMap(([, value]) => (value.kind === "field" ? [value.field] : []));
      // Also without fields: whoever opens a component on a record may open the record.
      const [row] = target ? await source.values(ctx, module, target, new Set(used)) : [];
      return {
        componentId: button.componentId,
        texts: Object.fromEntries(
          values.map(([name, value]) => [
            name,
            value.kind === "text" ? value.text : (row?.get(value.field) ?? ""),
          ]),
        ),
      };
    },

    /**
     * Runs the function or starts the kiosk of a button, with nothing but the rights of whoever
     * presses it. `fresh` starts a kiosk anew instead of offering an unfinished run.
     */
    async start(
      ctx: OrgContext,
      module: string,
      id: string,
      press: ButtonPress,
      fresh = false,
    ): Promise<ButtonOutcome> {
      const button = (await usable(ctx, module)).find((row) => row.id === id);
      if (!button || !(button.functionId || button.kioskId)) throw missing();
      const target = targetOf(button.place, parseInput(pressInput, press));
      const read = () => recordsOf(source, ctx, module, target);
      const records = await (button.functionId ? throughChannel("functions", read) : read());
      const recordId = RECORD_PLACES.includes(button.place) ? (records[0]?.id ?? null) : null;
      if (button.functionId)
        return {
          result: await source.runFunction(ctx, {
            functionId: button.functionId,
            ...(recordId ? { record: { module, id: recordId } } : {}),
            values: await startValues(ctx, source, module, button, records),
          }),
        };
      const record = recordId ? { module, recordId } : null;
      return { kiosk: await source.kiosks.start(ctx, id, record, fresh) };
    },

    /** The button beside Edit that opens a kiosk; its settings may show it too. */
    async ofKiosk(ctx: OrgContext, module: string, kioskId: string): Promise<CustomButton | null> {
      await assertCustomizer(ctx, module);
      const buttons = await withOrg(ctx, (tx) => read(tx, ctx.orgId, module));
      return (
        buttons.find((button) => button.kioskId === kioskId && button.place === "details") ?? null
      );
    },
  };
}
export type CustomButtonService = ReturnType<typeof createCustomButtonService>;
