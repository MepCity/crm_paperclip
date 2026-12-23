import { type CustomizationField, customizationCommandSchema } from "@crm/core/customization";
import { NOW_DEFAULT, TODAY_DEFAULT } from "@crm/core/records";
import { describe, expect, it } from "vitest";
import {
  changesOf,
  draftError,
  draftOf,
  FIELD_KINDS,
  fieldOf,
  newDraft,
  newOption,
  withKind,
} from "./field-draft";
import { apiNameFromLabel } from "./fields-model";

const choices = [newOption("Kuzey"), newOption("Güney")];
const drafted = (kind: (typeof FIELD_KINDS)[number]) => ({
  ...withKind(newDraft("s", "Products"), kind),
  label: "Bölge",
  options: choices,
  expression: "1 + 2",
});
const stored = (draft: ReturnType<typeof drafted>): CustomizationField => ({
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
  });
});

it("makes a free API name of any label", () => {
  expect(apiNameFromLabel("İşçilik ücreti (ığdır)")).toBe("Iscilik_Ucreti_Igdir");
  expect(apiNameFromLabel("3. taraf")).toBe("Custom_3_Taraf");
  expect(apiNameFromLabel("说明")).toBe("Custom_Field");
  expect(apiNameFromLabel("Phone", ["phone", "Phone1"])).toBe("Phone2");
});
