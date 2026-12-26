import { type CustomizationField, customizationCommandSchema } from "@crm/core/customization";
import {
  addressPartNames,
  MAX_FIELD_API_NAME,
  NOW_DEFAULT,
  TODAY_DEFAULT,
} from "@crm/core/records";
import { describe, expect, it } from "vitest";
import {
  changesOf,
  draftError,
  draftOf,
  FIELD_KINDS,
  type FieldDraft,
  fieldOf,
  hasMultipleLines,
  mergeBulkOptions,
  newColumn,
  newDraft,
  newOption,
  withKind,
  withRollup,
} from "./field-draft";
import { apiNameFromLabel } from "./fields-model";

const choices = [newOption("Kuzey"), newOption("Güney")];
const column = (label: string, kind: (typeof FIELD_KINDS)[number], more = {}, given = false) =>
  newColumn({ ...withKind(newDraft("", "Accounts", true), kind), label, ...more }, given);
const rowsOf = (...columns: ReturnType<typeof column>[]) => ({
  ...newDraft("s", "").subform,
  columns,
});
const drafted = (kind: (typeof FIELD_KINDS)[number]) => ({
  ...withKind(newDraft("s", "Products"), kind),
  label: "Bölge",
  options: choices,
  relatedLabel: "Linked",
  expression: "1 + 2",
  rollup: { ...newDraft("s", "").rollup, module: "Deals", field: "Account_Name" },
  subform: rowsOf(column("Görev", "text")),
});
const stored = (draft: FieldDraft): CustomizationField => ({
  ...fieldOf(draft, []),
  id: "f1",
  lifecycle: "active",
});

describe("field draft", () => {
  it.each(FIELD_KINDS)("makes a field the server accepts of kind %s", (kind) => {
    const draft = drafted(kind);
    expect(draftError(draft, [])).toBeNull();
    const command = { type: "field.create", field: fieldOf(draft, []) };
    expect(customizationCommandSchema.safeParse(command).error).toBeUndefined();
    const field = stored(draft);
    // Opening and saving without a change sends nothing.
    expect(changesOf(draftOf(field, "s"), field)).toEqual({});
  });

  it("marks health data only on fields that can carry it", () => {
    const marked = { ...drafted("text"), health: true };
    const field = stored(marked);
    expect(field.health).toBe(true);
    expect(changesOf(draftOf(field, "s"), field)).toEqual({});
    expect(changesOf({ ...draftOf(field, "s"), health: false }, field)).toEqual({ health: false });
    expect(fieldOf(drafted("text"), [])).not.toHaveProperty("health");
    expect(fieldOf({ ...marked, kind: "formula" }, [])).toMatchObject({ health: false });
  });

  it("keeps the stored value of a renamed option and orders options as shown", () => {
    const field = stored(drafted("picklist"));
    const draft = draftOf(field, "s");
    const [north, south] = draft.options;
    if (!north || !south) throw new Error("options");
    const options = [south, { ...north, label: "Kuzeydoğu" }, newOption("Batı")];
    expect(changesOf({ ...draft, options }, field)).toEqual({
      picklist: [
        { displayValue: "Güney", storedValue: "Güney" },
        { displayValue: "Kuzeydoğu", storedValue: "Kuzey" },
        { displayValue: "Batı", storedValue: "Batı" },
      ],
    });
  });

  it("gives an option a colour, takes it away again and refuses an unknown one", () => {
    const field = stored(drafted("picklist"));
    const draft = draftOf(field, "s");
    const [first, second] = draft.options;
    if (!first || !second) throw new Error("Two options expected");
    const { picklist } = changesOf(
      { ...draft, options: [{ ...first, color: "green" }, second] },
      field,
    );
    expect(picklist).toEqual([
      { displayValue: "Kuzey", storedValue: "Kuzey", color: "green" },
      { displayValue: "Güney", storedValue: "Güney" },
    ]);
    const colored = { ...field, picklist };
    const again = draftOf(colored, "s");
    expect(changesOf(again, colored)).toEqual({});
    expect(
      changesOf(
        { ...again, options: again.options.map((o) => ({ ...o, color: undefined })) },
        colored,
      ).picklist?.[0],
    ).toEqual({ displayValue: "Kuzey", storedValue: "Kuzey" });
    const command = (color: string) => ({
      type: "field.patch",
      fieldId: "f1",
      properties: { picklist: [{ displayValue: "a", storedValue: "a", color }] },
    });
    expect(customizationCommandSchema.safeParse(command("green")).success).toBe(true);
    expect(customizationCommandSchema.safeParse(command("url(x)")).success).toBe(false);
  });

  it("sends only the changed format of an auto number and of radio buttons", () => {
    const numbered = stored(drafted("autonumber"));
    expect(changesOf({ ...draftOf(numbered, "s"), prefix: "T-{YY}-" }, numbered)).toEqual({
      autoNumber: { prefix: "T-{YY}-", start: 1, suffix: "" },
    });
    // The database keeps no key order.
    const reordered = { ...numbered, autoNumber: { suffix: "", start: 1, prefix: "" } };
    expect(changesOf(draftOf(reordered, "s"), reordered)).toEqual({});
    const radio = stored(drafted("radio"));
    expect(radio).toMatchObject({ dataType: "picklist", radio: { style: "radio", show: "all" } });
    expect(changesOf({ ...draftOf(radio, "s"), radioStyle: "group" }, radio)).toEqual({
      radio: { style: "group", show: "all" },
    });
  });

  it("says how many files a field takes, as a field and as a column of a subform", () => {
    const pictures = stored(drafted("imageupload"));
    expect(pictures).toMatchObject({ dataType: "imageupload", upload: { maxFiles: 10 } });
    expect(changesOf({ ...draftOf(pictures, "s"), maxFiles: "4" }, pictures)).toEqual({
      upload: { maxFiles: 4 },
    });
    expect(stored(drafted("fileupload"))).toMatchObject({
      ...{ acceptsJsonArray: true, massUpdate: false, upload: { maxFiles: 1 } },
    });
    const rows = rowsOf(column("Fiş", "fileupload", { maxFiles: "5" }));
    expect(stored({ ...drafted("subform"), subform: rows }).subform?.columns).toMatchObject([
      { dataType: "fileupload", upload: { maxFiles: 5 } },
    ]);
  });

  it("asks a multi-select lookup for its list title in the other module", () => {
    const draft = { ...drafted("multiselectlookup"), target: "Accounts", relatedLabel: " " };
    expect(draftError(draft, [])).toEqual({ key: "settings.fieldEditor.errors.relatedLabel" });
    const linked = stored({ ...draft, relatedLabel: " Partner of " });
    expect(linked).toMatchObject({
      ...{ dataType: "multiselectlookup", acceptsJsonArray: true, massUpdate: false },
      ...{ lookup: { module: "Accounts" }, relatedLabel: "Partner of" },
    });
    expect(changesOf(draftOf(linked, "s"), linked)).toEqual({});
    expect(changesOf({ ...draftOf(linked, "s"), relatedLabel: "Deals" }, linked)).toEqual({
      relatedLabel: "Deals",
    });
  });

  it("reads a formula like the server and keeps its return type", () => {
    const area = stored({ ...drafted("formula"), returnType: "currency" });
    expect(area).toMatchObject({
      ...{ dataType: "currency", decimalPlaces: 2, readOnly: true, massUpdate: false },
      formula: { expression: "1 + 2", blank: "empty" },
    });
    const draft = draftOf(area, "s");
    expect(draft).toMatchObject({ kind: "formula", returnType: "currency" });
    expect(changesOf({ ...draft, blank: "zero", autoRefresh: true }, area)).toEqual({
      formula: { expression: "1 + 2", blank: "zero", autoRefresh: true },
    });
    const problem = (expression: string, fields: CustomizationField[] = []) =>
      draftError({ ...draft, expression }, fields, "Leads")
        ?.key.split(".")
        .pop();
    expect(problem("")).toBe("formulaEmpty");
    expect(problem(`\${${area.apiName}}`, [area])).toBe("formulaCycle");
    expect(problem("'a'")).toBe("formulaReturn");
    const other = {
      ...stored({ ...drafted("formula"), label: "Other", expression: `\${${area.apiName}}` }),
      id: "f2",
    };
    expect(problem(`\${${other.apiName}}`, [area, other])).toBe("formulaCycle");
    expect(draftError({ ...drafted("formula"), returnType: "text" }, [])?.key).toContain("Return");
  });

  it("lays out a subform, keeps the identity of its columns and says which one is wrong", () => {
    const [hours, rate] = [column("Saat", "double"), column("Ücret", "currency")];
    const amount = column("Tutar", "formula", {
      ...{ expression: `\${Saat} * \${Ucret}`, returnType: "currency" },
    });
    const customer = column("Müşteri", "lookup");
    const task = column("Görev", "text", { required: true, maxLength: "20" });
    const subform = {
      ...rowsOf(task, hours, rate, amount, customer),
      ...{ maxRows: "9", bulkAdd: customer.key, title: task.key },
    };
    const work = stored({ ...drafted("subform"), subform });
    expect(work).toMatchObject({
      ...{ dataType: "subform", acceptsJsonArray: true, massUpdate: false },
      subform: {
        ...{ type: "standard", maxRows: 9, reorder: true, bulkAdd: "Musteri", title: "Gorev" },
        columns: [
          { apiName: "Gorev", label: "Görev", required: true, maxLength: 20 },
          { apiName: "Saat", dataType: "double", decimalPlaces: 2 },
          { apiName: "Ucret", dataType: "currency" },
          { apiName: "Tutar", dataType: "currency", formula: { blank: "empty" } },
          { apiName: "Musteri", lookup: { module: "Accounts" } },
        ],
      },
    });
    const opened = draftOf(work, "s");
    expect(changesOf(opened, work)).toEqual({});
    const [first, ...others] = opened.subform.columns;
    if (!first) throw new Error("columns");
    const renamed = { ...first, draft: { ...first.draft, label: "İş" } };
    const removed = { ...opened.subform, removed: ["Saat"] };
    const changed = changesOf(
      { ...opened, subform: { ...removed, columns: [renamed, ...others, column("Saat", "text")] } },
      work,
    ).subform;
    expect(changed?.columns[0]).toMatchObject({ apiName: "Gorev", label: "İş" });
    expect(changed?.columns.at(-1)?.apiName).toBe("Saat1");
    const problem = (next: Partial<typeof subform>) =>
      draftError({ ...opened, subform: { ...opened.subform, ...next } }, []);
    expect(problem({ columns: [...others, column("", "text")] })).toEqual({
      ...{ key: "settings.fieldEditor.errors.label", column: "5" },
    });
    expect(problem({ columns: opened.subform.columns.slice(2) })).toMatchObject({
      ...{ key: "serverErrors.messages.formulaField", column: "Tutar" },
    });
    expect(problem({ maxRows: "101" })?.key).toContain("subformMaxRows");
    expect(problem({ columns: [] })?.key).toContain("subformColumns");
  });

  it("names the rows of a fixed subform by the options of its pick lists", () => {
    const quarter = column("Çeyrek", "picklist", { options: choices }, true);
    const target = column("Hedef", "integer");
    const [north, south] = choices;
    const row = (id: string, option = "") => ({ id, values: { [quarter.key]: option } });
    const subform = {
      ...{ ...rowsOf(quarter, target), type: "fixed" as const },
      rows: [row("a", south?.key), row("b", north?.key)],
    };
    const plan = stored({ ...drafted("subform"), subform });
    expect(plan.subform).toMatchObject({
      ...{ type: "fixed", maxRows: 2, reorder: false },
      columns: [{ apiName: "Ceyrek", given: true }, { apiName: "Hedef" }],
      rows: [
        { id: "a", values: { Ceyrek: "Güney" } },
        { id: "b", values: { Ceyrek: "Kuzey" } },
      ],
    });
    expect(changesOf(draftOf(plan, "s"), plan)).toEqual({});
    const problem = (next: Partial<typeof subform>) =>
      draftError({ ...drafted("subform"), subform: { ...subform, ...next } }, [])?.key;
    expect(problem({})).toBeUndefined();
    expect(problem({ rows: [row("a")] })).toContain("subformRows");
    expect(problem({ rows: [] })).toContain("subformRows");
    expect(problem({ columns: [target] })).toContain("subformGiven");
    expect(problem({ columns: [quarter] })).toContain("subformColumns");
  });

  it("adds up the rows of a subform and tells them from a lookup to the module itself", () => {
    const amount = stored({ ...drafted("currency"), label: "Amount" });
    const related = [
      { module: "Accounts", links: ["Work"], subform: "Work", fields: [amount] },
      { module: "Accounts", links: ["Parent_Account"], fields: [] },
    ];
    const draft = { ...drafted("rollup"), rollup: newDraft("s", "").rollup };
    const change = { module: "Accounts", field: "Work", function: "sum" as const };
    const sum = { ...draft, ...withRollup(draft, change, related) };
    const done = { ...sum, ...withRollup(sum, { aggregate: amount.apiName }, related) };
    const total = stored(done);
    expect(total).toMatchObject({
      dataType: "currency",
      rollup: { ...change, aggregate: amount.apiName, subform: true },
    });
    expect(changesOf(draftOf(total, "s"), total)).toEqual({});
    const parent = withRollup(done, { field: "Parent_Account" }, related);
    expect(parent.rollup).toMatchObject({ subform: false, aggregate: "" });
  });

  it("keeps the kind of result of a stored rollup and its conditions", () => {
    const amount = stored({ ...drafted("currency"), label: "Amount" });
    const related = [{ module: "Deals", links: ["Account_Name"], fields: [amount] }];
    const draft = { ...drafted("rollup"), rollup: newDraft("s", "").rollup };
    const problem = (next: FieldDraft) => draftError(next, [], "Accounts", related)?.key;
    expect(problem(draft)).toContain("rollupModule");
    const count = {
      ...draft,
      ...withRollup(draft, { module: "Deals", field: "Account_Name" }, related),
    };
    expect(problem(count)).toBeUndefined();
    expect(fieldOf(count, [])).toMatchObject({ dataType: "integer", readOnly: true });
    expect(fieldOf(count, [])).not.toHaveProperty("decimalPlaces");
    const sum = { ...count, ...withRollup(count, { function: "sum" }, related) };
    expect(problem(sum)).toContain("rollupField");
    const done = { ...sum, ...withRollup(sum, { aggregate: amount.apiName }, related) };
    const area = stored(done);
    expect(area).toMatchObject({ dataType: "currency", decimalPlaces: 2 });
    const edited = draftOf(area, "s");
    expect(changesOf(edited, area)).toEqual({});
    const criteria = {
      ...{ join: "and" as const },
      rows: [
        {
          ...{ id: 1, field: amount.apiName, valueTo: null, value: null },
          comparator: "greater_than" as const,
        },
      ],
    };
    const conditional = { ...edited, ...withRollup(edited, { criteria }, related) };
    expect(problem(conditional)).toContain("rollupCriteria");
    // Another field to sum up cannot be a day, which the function does not take.
    expect(withRollup(done, { function: "earliest" }, related).rollup?.aggregate).toBe("");
  });

  it("drops a default value together with the option it named", () => {
    const field = { ...stored(drafted("picklist")), defaultValue: "Kuzey" };
    const draft = draftOf(field, "s");
    expect(changesOf({ ...draft, options: draft.options.slice(1) }, field)).toMatchObject({
      defaultValue: null,
    });
  });

  it("stores the creation day and moment as tokens", () => {
    expect(fieldOf({ ...drafted("date"), onCreation: true }, []).defaultValue).toBe(TODAY_DEFAULT);
    expect(fieldOf({ ...drafted("datetime"), onCreation: true }, []).defaultValue).toBe(
      NOW_DEFAULT,
    );
  });

  it("names what is wrong", () => {
    const key = (draft: Parameters<typeof draftError>[0], others: CustomizationField[] = []) =>
      draftError(draft, others)?.key.split(".").pop();
    const text = drafted("text");
    expect(key({ ...text, label: " " })).toBe("label");
    expect(key({ ...text, label: "BÖLGE" }, [stored(text)])).toBe("labelExists");
    expect(key({ ...text, maxLength: "300" })).toBe("length");
    expect(key({ ...drafted("double"), decimals: "12" })).toBe("decimals");
    expect(key({ ...drafted("autonumber"), start: "x" })).toBe("start");
    const four = ["a", "b", "c", "d"].map((name) => newOption(name));
    expect(key({ ...drafted("radio"), options: four })).toBe("radioLimit");
    expect(key({ ...drafted("integer"), defaultValue: "abc" })).toBe("defaultValue");
    expect(key({ ...drafted("picklist"), options: [] })).toBe("options");
    expect(key({ ...drafted("picklist"), options: [newOption("a"), newOption("")] })).toBe(
      "optionEmpty",
    );
    expect(key({ ...drafted("picklist"), options: [newOption("a"), newOption("A")] })).toBe(
      "optionExists",
    );
    expect(key({ ...drafted("picklist"), options: [newOption("a".repeat(121))] })).toBe(
      "optionLength",
    );
  });

  it("merges bulk options with starter replacement, Turkish dedupe, limits and paste placement", () => {
    expect(hasMultipleLines("Adana")).toBe(false);
    expect(hasMultipleLines("Adana\n")).toBe(false);
    expect(hasMultipleLines("Adana\nBursa")).toBe(true);

    // Replaces untouched empty starter options, trims, drops blanks and Turkish-case duplicates.
    const starters = [newOption(), newOption()];
    const first = mergeBulkOptions(starters, "  İstanbul \n\n İSTANBUL \n Iğdır \n ığdır \n");
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("expected ok");
    expect(first.options.map((o) => o.label)).toEqual(["İstanbul", "Iğdır"]);
    expect(first.added).toBe(2);
    expect(first.skipped).toBe(2);

    // Deduplicates against existing renamed option's storedValue as well as its current label.
    const renamed = [newOption("Yeni", { displayValue: "Eski", storedValue: "Eski" })];
    const againstStored = mergeBulkOptions(renamed, "yeni\nEski\nÜçüncü");
    expect(againstStored.ok).toBe(true);
    if (!againstStored.ok) throw new Error("expected ok");
    expect(againstStored.options.map((o) => o.label)).toEqual(["Yeni", "Üçüncü"]);
    expect(againstStored.skipped).toBe(2);

    // Refuses lines longer than 120 characters after trimming.
    const exact = mergeBulkOptions(starters, `  ${"a".repeat(120)}  `);
    expect(exact.ok).toBe(true);
    const tooLong = mergeBulkOptions(starters, "a".repeat(121));
    expect(tooLong).toEqual({
      ok: false,
      error: { key: "settings.fieldEditor.errors.optionLength", values: { max: 120 } },
    });

    // Enforces radio option limit after replacing starter options and dropping duplicates.
    const radioFit = mergeBulkOptions(starters, "Evet\nHayır\nBelki", { maxOptions: 3 });
    expect(radioFit.ok).toBe(true);
    const radioOverflow = mergeBulkOptions(starters, "Evet\nHayır\nBelki\nDiğer", {
      maxOptions: 3,
    });
    expect(radioOverflow).toEqual({
      ok: false,
      error: { key: "settings.fieldEditor.errors.radioLimit", values: { max: 3 } },
    });

    // Inserts right after a filled row when pasting in place.
    const existing = [newOption("Bir"), newOption("Dört")];
    const pasted = mergeBulkOptions(existing, "İki\nÜç", { insertAt: 0 });
    expect(pasted.ok).toBe(true);
    if (!pasted.ok) throw new Error("expected ok");
    expect(pasted.options.map((o) => o.label)).toEqual(["Bir", "İki", "Üç", "Dört"]);
  });
});

it("makes a free API name of any label", () => {
  expect(apiNameFromLabel("İşçilik ücreti (ığdır)")).toBe("Iscilik_Ucreti_Igdir");
  expect(apiNameFromLabel("3. taraf")).toBe("Custom_3_Taraf");
  expect(apiNameFromLabel("说明")).toBe("Custom_Field");
  expect(apiNameFromLabel("Phone", ["phone", "Phone1"])).toBe("Phone2");
});

it("uses a bounded address name even when an existing field has one of its member names", () => {
  const draft = { ...drafted("address"), label: "A".repeat(100) };
  const initial = fieldOf(draft, []).apiName;
  const taken = addressPartNames(initial).map((name) => name.toLowerCase());
  const named = fieldOf(draft, taken).apiName;
  expect(named).not.toBe(initial);
  expect(
    addressPartNames(named).every(
      (name) => name.length <= MAX_FIELD_API_NAME && !taken.includes(name.toLowerCase()),
    ),
  ).toBe(true);
});
