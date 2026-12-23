import { sql } from "drizzle-orm";
import { z } from "zod";
import { ConflictError, errorText, parseInput, ValidationError } from "../errors";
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
  BUTTON_PLACES,
  type ButtonPlace,
  LAYOUT_PLACES,
  MAX_BUTTON_RECORDS,
  MAX_BUTTONS,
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
}

export interface CustomButtonInput {
  name: string;
  description: string;
  action: "url" | "webTab" | "component";
  /** Empty for a button that opens a web tab or a component. */
  url: string;
  webTabId: string | null;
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
  place: ButtonPlace;
  relatedList: string | null;
  /** The web tab it opens; null for a button whose address the server fills in on each click. */
  webTabId: string | null;
  /** The interface component it opens in a window over the page. */
  componentId?: string | null;
  /** False when a mail or phone program takes over instead of a new tab. */
  opensTab: boolean;
}
/** What was on the screen when the button was pressed. */
export type ButtonPress =
  | { recordIds: readonly string[] }
  | { recordId: string | null; form: Readonly<Record<string, unknown>> };

const buttonInput = z.strictObject({
  name: z.string().trim().min(1).max(30),
  description: z.string().trim().max(250),
  action: z.literal("url"),
  url: addressInput,
  webTabId: z.any().transform(() => null),
  componentId: z
    .any()
    .optional()
    .transform(() => null),
  componentArguments: z
    .any()
    .optional()
    .transform((): ComponentArguments => ({})),
  encoding: encodingInput,
  place: z.enum(BUTTON_PLACES),
  layoutIds: z.array(z.string().min(1).max(200)).max(200),
  relatedList: z
    .string()
    .regex(/^[\w-]{1,100}$/)
    .nullable(),
  profileIds: profilesInput,
});
/** What belongs to an address is dropped when the button opens a web tab. */
const webTabInput = buttonInput.extend({
  action: z.literal("webTab"),
  url: z.any().transform(() => ""),
  encoding: z.any().transform((): AddressEncoding => "UTF-8"),
  webTabId: z.uuid(),
});
const componentInput = webTabInput.extend({
  action: z.literal("component"),
  webTabId: z.any().transform(() => null),
  componentId: z.uuid(),
  componentArguments: argumentsSchema,
});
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
    webTabId: row.web_tab_id === null ? null : String(row.web_tab_id),
    componentId: row.component_id === null ? null : String(row.component_id),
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
  button: z.infer<typeof componentInput>,
) {
  const variables = (await source.components(ctx)).get(button.componentId);
  if (!variables)
    throw invalid("componentId", "buttonComponent", "This component does not exist any more.");
  if (button.place === "mass")
    throw invalid("place", "buttonComponentMass", "A component opens for one record at a time.");
  const [without] = missingArguments(variables, button.componentArguments);
  if (without)
    throw new ValidationError({
      componentArguments: [
        errorText("componentArgument", `"${without.label}" needs a value.`, {
          name: without.label,
        }),
      ],
    });
  const used = Object.values(button.componentArguments).flatMap((value) =>
    value.kind === "field" ? [value.field] : [],
  );
  const known = await source.fields(ctx, module);
  const names = used.filter((field) => button.place === "list" || !known.has(field)).join(", ");
  if (names)
    throw new ValidationError({
      componentArguments: [errorText("addressField", `Unknown field: ${names}`, { names })],
    });
}

/** What the place needs must be there, and what does not belong to it is dropped. */
async function checked(
  source: ButtonSource,
  ctx: OrgContext,
  module: string,
  input: CustomButtonInput,
) {
  const button =
    input.action === "component"
      ? parseInput(componentInput, input)
      : input.action === "webTab"
        ? parseInput(webTabInput, input)
        : parseInput(buttonInput, input);
  if (button.action === "url") await checkAddress(source, ctx, module, button.url);
  else if (button.action === "component") await checkComponent(source, ctx, module, button);
  else if (!(await source.webTabs(ctx, "all")).has(button.webTabId))
    throw invalid("webTabId", "buttonWebTab", "This web tab does not exist any more.");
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
    const [layouts, tabs, components] = await Promise.all([
      buttons.some(({ place }) => LAYOUT_PLACES.includes(place))
        ? source.layouts(ctx, module)
        : none,
      buttons.some(({ webTabId }) => webTabId) ? source.webTabs(ctx, "own") : none,
      buttons.some(({ componentId }) => componentId)
        ? source.components(ctx)
        : new Map<string, unknown>(),
    ]);
    return buttons.filter(
      ({ place, layoutIds, webTabId, componentId }) =>
        (!LAYOUT_PLACES.includes(place) || layoutIds.some((id) => layouts.has(id))) &&
        (webTabId === null || tabs.has(webTabId)) &&
        (!componentId || components.has(componentId)),
    );
  };
  return {
    /** Every button of the module, for the settings. */
    async list(ctx: OrgContext, module: string): Promise<CustomButton[]> {
      await assertCustomizer(ctx);
      return withOrg(ctx, (tx) => read(tx, ctx.orgId, module));
    },

    async create(ctx: OrgContext, module: string, input: CustomButtonInput): Promise<string> {
      await assertCustomizer(ctx);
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
        const { rows } = await tx.execute(sql`
          INSERT INTO custom_buttons (organization_id, module, name, description, action, url,
            web_tab_id, component_id, component_arguments, encoding, place, layout_ids, related_list, profile_ids, created_by, updated_by)
          VALUES (${ctx.orgId}, ${module}, ${button.name}, ${button.description},
            ${button.action}, ${button.url}, ${button.webTabId}, ${button.componentId},
            ${JSON.stringify(button.componentArguments)}::jsonb, ${button.encoding}, ${button.place},
            ${textArray(button.layoutIds)}, ${button.relatedList},
            ${uuidArray(button.profileIds)}, ${ctx.userId}, ${ctx.userId})
          RETURNING id`);
        return String(rows[0]?.id);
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
      await assertCustomizer(ctx);
      const buttonId = parseInput(uuid, id);
      const button = await checked(source, ctx, module, input);
      await withOrg(ctx, async (tx) => {
        await checkProfiles(tx, ctx.orgId, button.profileIds);
        const { rowCount } = await tx.execute(sql`
          UPDATE custom_buttons SET name = ${button.name}, description = ${button.description},
            action = ${button.action}, url = ${button.url},
            web_tab_id = ${button.webTabId}, component_id = ${button.componentId},
            component_arguments = ${JSON.stringify(button.componentArguments)}::jsonb, encoding = ${button.encoding},
            place = ${button.place}, layout_ids = ${textArray(button.layoutIds)},
            related_list = ${button.relatedList},
            profile_ids = ${uuidArray(button.profileIds)}, updated_by = ${ctx.userId},
            updated_at = now(), revision = revision + 1
          WHERE organization_id = ${ctx.orgId} AND module = ${module} AND id = ${buttonId}
            AND revision = ${revision}`);
        if (rowCount) return;
        const exists = (await read(tx, ctx.orgId, module)).some((row) => row.id === buttonId);
        throw exists ? new ConflictError(stale()) : missing();
      }).catch((error) => {
        throw isUnique(error) ? nameTaken() : error;
      });
    },

    /** Answers the name of the deleted button. */
    async remove(ctx: OrgContext, module: string, id: string): Promise<string> {
      await assertCustomizer(ctx);
      const buttonId = parseInput(uuid, id);
      return withOrg(ctx, async (tx) => {
        const { rows } = await tx.execute(sql`
          DELETE FROM custom_buttons
          WHERE organization_id = ${ctx.orgId} AND module = ${module} AND id = ${buttonId}
          RETURNING name`);
        if (!rows[0]) throw missing();
        return String(rows[0].name);
      });
    },

    /** The buttons the reader's profile may use, for every place of the module. */
    async offered(ctx: OrgContext, module: string): Promise<OfferedButton[]> {
      return (await usable(ctx, module)).map((button) => ({
        id: button.id,
        name: button.name,
        description: button.description,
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
      // A web tab fills in its own address when it is opened.
      if (!button || button.webTabId || button.componentId) throw missing();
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
  };
}
export type CustomButtonService = ReturnType<typeof createCustomButtonService>;
