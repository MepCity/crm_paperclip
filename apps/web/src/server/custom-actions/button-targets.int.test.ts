import path from "node:path";
import { cloneProfile, listProfiles, putFieldPermissions, updateProfile } from "@crm/core/access";
import type { CustomButton, CustomButtonInput } from "@crm/core/custom-actions";
import type { FunctionArgument } from "@crm/core/functions";
import type { KioskDefinition } from "@crm/core/kiosks";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { expect, it } from "vitest";
import { getFunctions } from "@/lib/functions";
import { getKioskSetup } from "@/lib/kiosks";
import { getRecordService } from "@/lib/records";
import { kioskPlaces, placeKioskButton, unplaceKiosk } from "./kiosk-places";
import { customButtons, layoutsOf } from "./service";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const START = path.resolve(
  __dirname,
  "../../app/crm/v2.2/settings/custom_buttons/[buttonId]/start/route.ts",
);

async function setup() {
  const org = await createTestOrganization();
  const { ctx } = org;
  const standard = (await listProfiles(ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(ctx, {
    sourceProfileId: standard?.id as string,
    name: "Sales",
  });
  const member = await addAccessTestMember(ctx, { profile: profile.id });
  const profileIds = (await listProfiles(ctx)).map(({ id }) => id);
  const layoutIds = (await layoutsOf(ctx.orgId, "Leads")).map(({ id }) => id);
  const button = (change: Partial<CustomButtonInput>): CustomButtonInput => ({
    name: change.place ?? "Button",
    description: "",
    action: "url",
    url: "",
    webTabId: null,
    functionId: null,
    functionArguments: [],
    kioskId: null,
    encoding: "UTF-8",
    place: "row",
    layoutIds,
    relatedList: "notes",
    profileIds,
    ...change,
  });
  let count = 0;
  const write = async (code: string, args: FunctionArgument[] = []) => {
    count++;
    const made = await getFunctions().create(ctx, {
      name: `Function ${count}`,
      apiName: `function_${count}`,
      description: "",
      category: "button",
    });
    return getFunctions().save(ctx, made.id, { code, arguments: args }, made.revision);
  };
  const lead = (owner: string, fields: Record<string, string> = {}) =>
    getRecordService(ctx).create("Leads", {
      Last_Name: "Yılmaz",
      Company: "Mep",
      Owner: owner,
      ...fields,
    });
  const press = async (buttonId: string, body: unknown, who = member.headers) => {
    const { POST } = await import(START);
    const headers = new Headers(who);
    headers.set("X-CRM-ORG", ctx.orgSlug);
    headers.set("Origin", origin);
    const response: Response = await POST(
      new Request(`${origin}/crm/v2.2/x?module=Leads`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ buttonId }) },
    );
    return { status: response.status, body: await response.json() };
  };
  return { ctx, admin: org.admin, member, profile, button, write, lead, press };
}

it("runs a function as the person who presses, with the records of the place", async () => {
  const { ctx, admin, member, profile, button, write, lead, press } = await setup();
  await putFieldPermissions(ctx, {
    profileId: profile.id,
    module: "Leads",
    fields: [{ field: "Phone", access: "hidden" }],
  });
  const args: FunctionArgument[] = [
    { name: "ids", type: "list", value: null },
    { name: "names", type: "string", value: null },
    { name: "phone", type: "string", value: "default" },
    { name: "lead", type: "record", value: null },
    { name: "level", type: "number", value: 1 },
  ];
  const fn = await write(
    "return { ids, names, phone, lead, level, user: context.user.id, page: context.record };",
    args,
  );
  const make = (place: CustomButtonInput["place"], more: Partial<CustomButtonInput> = {}) =>
    customButtons().create(
      ctx,
      "Leads",
      button({
        place,
        action: "function",
        functionId: fn.id,
        functionArguments: [
          { name: "ids", from: { kind: "field", field: "id" } },
          { name: "names", from: { kind: "field", field: "Company" } },
          { name: "phone", from: { kind: "field", field: "Phone" } },
        ],
        ...more,
      }),
    );
  const [mass, edit, create] = [await make("mass"), await make("edit"), await make("create")];
  const [one, two, foreign] = [
    await lead(member.ctx.userId, { Phone: "555", Company: "Bir" }),
    await lead(member.ctx.userId, { Company: "İki" }),
    await lead(ctx.userId),
  ];

  expect(await press(mass, { record_ids: [one.id, two.id] })).toEqual({
    status: 200,
    body: {
      result: {
        runId: expect.any(String),
        ok: true,
        reason: null,
        refusal: null,
        result: {
          ids: [one.id, two.id],
          names: "Bir,İki",
          // Hidden from this person.
          phone: ",",
          lead: null,
          level: 1,
          user: member.ctx.userId,
          page: null,
        },
      },
    },
  });
  expect((await press(mass, { record_ids: [one.id, foreign.id] })).status).toBe(404);
  const many = Array.from({ length: 101 }, (_, n) => String(n));
  expect((await press(mass, { record_ids: many })).status).toBe(400);

  // The form wins over what is stored; a new record has no id.
  const form = { Company: "Taslak" };
  expect((await press(edit, { record_id: one.id, form })).body.result.result).toMatchObject({
    ids: [one.id],
    names: "Taslak",
    phone: null,
    page: { module: "Leads", id: one.id },
  });
  expect((await press(create, { record_id: null, form })).body.result.result).toMatchObject({
    ids: null,
    names: "Taslak",
    page: null,
  });
  const byAdmin = await press(edit, { record_id: one.id, form }, admin.headers);
  expect(byAdmin.body.result.result).toMatchObject({ phone: "555", user: ctx.userId });

  // What does not fit the place or the function is refused.
  const refused = async (place: CustomButtonInput["place"], from: unknown, name = "lead") =>
    expect(
      make(place, { name: "No", functionArguments: [{ name, from }] as never }),
    ).rejects.toMatchObject({
      fieldErrorTexts: { functionId: [{ key: "buttonFunctionArguments" }] },
    });
  await refused("mass", { kind: "record" });
  await refused("list", { kind: "field", field: "id" }, "ids");
  await refused("row", { kind: "field", field: "Nope" }, "names");
  await refused("row", { kind: "value", value: "three" }, "level");
  await refused("row", { kind: "value", value: 1 }, "gone");
});

it("gives nobody more rights: a locked record and an error in the code stay with the function", async () => {
  const { ctx, member, button, write, lead, press } = await setup();
  const fn = await write('return crm.update("Leads", lead.id, { Company: "Changed" }).Company;', [
    { name: "lead", type: "record", value: null },
  ]);
  const id = await customButtons().create(
    ctx,
    "Leads",
    button({
      action: "function",
      functionId: fn.id,
      functionArguments: [{ name: "lead", from: { kind: "record" } }],
    }),
  );
  const own = await lead(member.ctx.userId);
  expect((await press(id, { record_ids: [own.id] })).body.result).toMatchObject({
    ok: true,
    result: "Changed",
  });
  const locked = await lead(member.ctx.userId);
  const { locking } = getRecordService(ctx);
  await locking.configure("Leads", {
    manual: true,
    automatic: false,
    rules: [],
    exemptProfiles: [],
    restrictedActions: ["edit"],
    editableFields: [],
  });
  await locking.lock("Leads", locked.id, "Signed");
  expect((await press(id, { record_ids: [locked.id] })).body.result).toMatchObject({
    ok: false,
    reason: "script_error",
    // The sentence of the lock, without the words of the code.
    refusal: expect.stringMatching(/kilitli|locked/i),
    result: null,
  });
  expect((await getRecordService(ctx).get("Leads", locked.id)).fields.Company).toBe("Mep");
});

it("keeps a function while a button runs it, and a page without a button whose function is gone", async () => {
  const { ctx, member, profile, button, write } = await setup();
  const fn = await write("return 1");
  const input = button({ action: "function", functionId: fn.id });
  const id = await customButtons().create(ctx, "Leads", input);
  expect(await getFunctions().uses(ctx, fn.id)).toEqual([
    { kind: "button", id, name: "Button", module: "Leads" },
  ]);
  expect((await getFunctions().list(ctx))[0]?.used).toBe(true);
  await expect(getFunctions().remove(ctx, fn.id)).rejects.toMatchObject({
    messageKey: "functionInUse",
  });
  const { name, apiName, description } = fn;
  await expect(
    getFunctions().rename(
      ctx,
      fn.id,
      { name, apiName, description, category: "standalone" },
      fn.revision,
    ),
  ).rejects.toMatchObject({ fieldErrors: { category: ["in_use"] } });

  // Whoever may set up buttons, but is no administrator, changes the rest of the button only.
  const { permissions } = profile;
  await updateProfile(ctx, {
    profileId: profile.id,
    permissions: { ...permissions, admin: { ...permissions.admin, moduleCustomization: true } },
  });
  await customButtons().update(member.ctx, "Leads", id, 1, { ...input, name: "Renamed" });
  const refused = { fieldErrorTexts: { functionId: [{ key: "buttonFunctionAdmin" }] } };
  await expect(
    customButtons().update(member.ctx, "Leads", id, 2, { ...input, place: "details" }),
  ).rejects.toMatchObject(refused);
  await expect(
    customButtons().create(member.ctx, "Leads", { ...input, name: "Mine" }),
  ).rejects.toMatchObject(refused);

  await customButtons().remove(ctx, "Leads", id);
  await getFunctions().remove(ctx, fn.id);
  await expect(customButtons().create(ctx, "Leads", input)).rejects.toMatchObject({
    fieldErrorTexts: { functionId: [{ key: "buttonFunction" }] },
  });
  expect(await customButtons().offered(ctx, "Leads")).toEqual([]);
});

const inputOf = ({ id, module, revision, updatedBy, updatedAt, ...input }: CustomButton) => input;

const definition: KioskDefinition = {
  start: "s1",
  elements: [
    {
      kind: "screen",
      id: "s1",
      name: "Visit",
      x: 0,
      y: 0,
      items: [{ kind: "text", id: "t1", text: "Ask" }],
      buttons: [{ id: "go", label: "Next", style: "primary", next: null }],
    },
  ],
};

it("is one button, whether it is placed from the kiosk page or from the button page", async () => {
  const { ctx, member, profile, lead, press } = await setup();
  const kiosks = getKioskSetup();
  const publish = async (name: string, module: "Leads" | null) => {
    const made = await kiosks.create(ctx, { name, apiName: name, description: "", module });
    const head = { name, description: "" };
    return kiosks.publish(ctx, made.id, made.revision, { head, definition });
  };
  const kiosk = await publish("Visit", "Leads");
  const place = (title: string, profileIds: string[]) =>
    placeKioskButton(ctx, kiosk, { kind: "record", title, profileIds });
  // A place from before kiosks were buttons goes with the first save.
  await kiosks.place(ctx, kiosk.id, { kind: "record", title: "Old", profileIds: [profile.id] });

  const made = await place("Visit now", [profile.id]);
  expect(made).toMatchObject({ created: true });
  const buttons = await customButtons().list(ctx, "Leads");
  expect(buttons).toMatchObject([
    { id: made?.id, name: "Visit now", action: "kiosk", kioskId: kiosk.id, place: "details" },
  ]);
  const places = await kioskPlaces(ctx, kiosk);
  expect(places).toMatchObject([{ id: made?.id, kind: "record", title: "Visit now" }]);
  expect(places[0]?.profileIds).toContain(profile.id);

  // Changed on the button page, seen on the kiosk page, and the other way round.
  const [stored] = buttons;
  if (!stored) throw new Error("no button");
  await customButtons().update(ctx, "Leads", stored.id, 1, { ...inputOf(stored), name: "Again" });
  expect(await kioskPlaces(ctx, kiosk)).toMatchObject([{ id: made?.id, title: "Again" }]);
  expect(await place("Third", [profile.id])).toEqual({ id: made?.id, created: false });
  expect(await customButtons().list(ctx, "Leads")).toMatchObject([{ name: "Third" }]);

  const [own, foreign] = [await lead(member.ctx.userId), await lead(ctx.userId)];
  const started = await press(stored.id, { record_ids: [own.id] });
  expect(started.body.kiosk.run).toMatchObject({ status: "waiting", page: { title: "Visit" } });
  expect((await press(stored.id, { record_ids: [foreign.id] })).status).toBe(404);
  await place("Third", []);
  expect((await press(stored.id, { record_ids: [own.id] })).status).toBe(404);

  const used = { messageKey: "kioskUsed" };
  await expect(kiosks.setEnabled(ctx, kiosk.id, false)).rejects.toMatchObject(used);
  await expect(kiosks.remove(ctx, kiosk.id)).rejects.toMatchObject(used);

  // A second button for another kiosk; retargeting frees the first kiosk.
  const other = await publish("Other", null);
  const third = (await customButtons().list(ctx, "Leads"))[0];
  if (!third) throw new Error("no button");
  await customButtons().update(ctx, "Leads", third.id, third.revision, {
    ...inputOf(third),
    kioskId: other.id,
  });
  expect(await kioskPlaces(ctx, kiosk)).toEqual([]);
  await kiosks.remove(ctx, kiosk.id);
  await expect(kiosks.remove(ctx, other.id)).rejects.toMatchObject(used);
  await customButtons().remove(ctx, "Leads", third.id);
  await kiosks.remove(ctx, other.id);

  // Taken out on the kiosk page, the button is gone everywhere.
  const last = await publish("Last", "Leads");
  const placed = await placeKioskButton(ctx, last, {
    kind: "record",
    title: "Last",
    profileIds: [],
  });
  expect(await unplaceKiosk(ctx, last, placed?.id ?? "")).toBe("Last");
  expect(await customButtons().list(ctx, "Leads")).toEqual([]);
  expect(await kioskPlaces(ctx, last)).toEqual([]);
});
