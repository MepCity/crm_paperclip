import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createFixtureRecordService } from "../fixture";
import { answerCriteria } from "./guided";
import type { GuidedAnswer, GuidedFlowInput } from "./model";
import { CpqService } from "./service";

const setup = () => {
  const context = {
    orgId: randomUUID(),
    orgSlug: "guided",
    orgName: "Synthetic organization",
    userId: "test-user",
    role: "admin" as const,
  };
  return {
    context,
    records: createFixtureRecordService(context),
    flows: new CpqService(context, "guided"),
  };
};
const flow = (more: Partial<GuidedFlowInput> = {}): GuidedFlowInput => ({
  name: "Find",
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  questions: [
    {
      title: "Kind",
      text: "What is it for?",
      inputs: [
        { module: "Products", field: "Product_Category" },
        { module: "Products", field: "Unit_Price" },
      ],
    },
    {
      title: "Maker",
      text: "Who makes it?",
      inputs: [{ module: "Vendors", field: "Vendor_Name" }],
    },
  ],
  ...more,
});
const fieldsOf = (work: Promise<unknown>): Promise<Record<string, unknown> | null> =>
  work.then(
    () => null,
    (error) => error.fieldErrors ?? { message: error.message },
  );

describe("guided flows", () => {
  it("narrows the active products with every answer and never shows an inactive one", async () => {
    const { records, flows } = setup();
    const vendor = await records.create("Vendors", { Vendor_Name: "İzmir Boru" });
    const category = (await records.getModule("Products")).fields
      .find(({ apiName }) => apiName === "Product_Category")
      ?.picklist?.map(({ storedValue }) => storedValue)
      .filter((value) => value !== "-None-") as string[];
    const [first, second] = category as [string, string];
    const add = (Product_Name: string, Unit_Price: number, more = {}) =>
      records.create("Products", { Product_Name, Unit_Price, ...more });
    await add("Guided A", 100.1, {
      Product_Category: first,
      Vendor_Name: { module: "Vendors", id: vendor.id },
    });
    await add("Guided B", 100.2, { Product_Category: first });
    await add("Guided C", 50, { Product_Category: second });
    await add("Guided D", 100, { Product_Category: first, Product_Active: false });
    const { rule } = await flows.save(flow());
    const names = async (answers: GuidedAnswer[]) => {
      const found = await records.guidedProducts?.("Quotes", rule.id, answers);
      return found?.products
        .map(({ name }) => name)
        .filter((name) => name.startsWith("Guided"))
        .sort();
    };
    expect(await names([])).toEqual(["Guided A", "Guided B", "Guided C"]);
    expect(await names([{ question: 0, input: 0, options: [first] }])).toEqual([
      "Guided A",
      "Guided B",
    ]);
    expect(await names([{ question: 0, input: 0, options: [first, second] }])).toHaveLength(3);
    // Both ends belong to the range.
    expect(await names([{ question: 0, input: 1, from: 100.1, to: 100.2 }])).toEqual([
      "Guided A",
      "Guided B",
    ]);
    const maker = { question: 1, input: 0, text: " boru " };
    expect(await names([maker])).toEqual(["Guided A"]);
    expect(await names([maker, { question: 0, input: 1, from: 100.2 }])).toEqual([]);
    // What is left open, or asks for a question that is not there, narrows nothing.
    expect(
      await names([
        { question: 0, input: 0, options: [] },
        { question: 0, input: 1, from: null, to: null },
        { question: 1, input: 0, text: "  " },
        { question: 9, input: 0, text: "x" },
      ]),
    ).toHaveLength(3);
  });

  it("offers only switched-on flows of the module, and none once it is off", async () => {
    const { records, flows } = setup();
    const { rule } = await flows.save(flow());
    expect(await records.guidedFlows?.("Quotes")).toEqual([
      { id: rule.id, name: "Find", description: "", questions: rule.questions },
    ]);
    expect(await records.guidedFlows?.("Invoices")).toEqual([]);
    await expect(records.guidedProducts?.("Invoices", rule.id, [])).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(records.guidedFlows?.("Accounts")).rejects.toMatchObject({ code: "not_found" });
    await flows.setActive(rule.id, false);
    expect(await records.guidedFlows?.("Quotes")).toEqual([]);
    await expect(records.guidedProducts?.("Quotes", rule.id, [])).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("refuses flows that break the limits or ask what cannot be asked", async () => {
    const { flows } = setup();
    const [one] = flow().questions as [GuidedFlowInput["questions"][number]];
    const questions = (...all: object[]) =>
      fieldsOf(flows.save(flow({ questions: all as GuidedFlowInput["questions"] })));
    expect(await questions()).toHaveProperty(["questions"]);
    expect(await questions(...Array(11).fill(one))).toHaveProperty(["questions"]);
    // Ten questions of two inputs are more than the eighteen of the reference.
    expect(await questions(...Array(10).fill(one))).toHaveProperty(["questions"]);
    expect(await questions(...Array(9).fill(one))).toBeNull();
    expect(await questions({ ...one, title: " " })).toHaveProperty(["questions.0.title"]);
    expect(await questions({ ...one, text: "x".repeat(251) })).toHaveProperty(["questions.0.text"]);
    expect(await questions({ ...one, inputs: [] })).toHaveProperty(["questions.0.inputs"]);
    for (const input of [
      { module: "Products", field: "Product_Active" },
      { module: "Products", field: "Vendor_Name" },
      { module: "Products", field: "Nothing" },
    ])
      expect(await questions({ ...one, inputs: [input] })).toHaveProperty(["questions.0.inputs.0"]);
    expect(
      await questions({ ...one, inputs: [{ module: "Accounts", field: "Account_Name" }] }),
    ).toHaveProperty(["questions.0.inputs.0.module"]);
    expect(await questions({ ...one, inputs: [one.inputs[0], one.inputs[0]] })).toHaveProperty([
      "questions.0.inputs.1",
    ]);
  });

  it("asks a yes-or-no field for what was answered, no included", () => {
    const field = { apiName: "Taxable", label: "Taxable", dataType: "boolean" } as never;
    expect(answerCriteria(field, { question: 0, input: 0, flag: false })).toEqual({
      field: "Taxable",
      comparator: "equal",
      value: false,
    });
    expect(answerCriteria(field, { question: 0, input: 0, flag: null })).toBeNull();
  });
});
