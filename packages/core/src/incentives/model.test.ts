import { describe, expect, it } from "vitest";
import type { RecordData } from "../records/contract";
import type { RecordHistoryEvent } from "../records/history";
import { windowOpen } from "./follow";
import {
  type PlanInput,
  planInputSchema,
  planProblems,
  planState,
  structureProblem,
} from "./model";
import { eventMoment } from "./moment";

const USER = "00000000-0000-4000-8000-000000000001";
const plan = (changes: Partial<PlanInput> = {}): PlanInput => ({
  name: "Deals",
  code: "D-1",
  description: "",
  type: "transaction",
  basis: "total",
  event: {
    module: "Deals",
    when: "both",
    criteria: { field: "Stage", comparator: "equal", value: "Closed Won" } as never,
    dateField: null,
    recipientField: "Owner",
    amountField: "Amount",
    itemsField: null,
    itemAmount: "Net_Total",
  },
  adjustment: {
    days: 90,
    from: "event",
    clawback: { kind: "unmet" },
    clawbackApproval: true,
  },
  quota: null,
  sets: [
    {
      name: "",
      products: null,
      structure: { kind: "fixed", value: "percent", amount: 5, tiers: [] },
    },
  ],
  recipients: [{ kind: "user", id: USER }],
  approval: {
    steps: [{ kind: "user", id: USER, mode: "any" }],
    method: "all",
    order: "sequential",
    allowSelf: false,
  },
  from: "2026-01-01",
  to: "2026-12-31",
  ...changes,
});

describe("a plan", () => {
  it("is complete or names the step that is not", () => {
    expect(planProblems(plan())).toEqual({});
    expect(planInputSchema.parse(plan())).toEqual(plan());
    const base = plan();
    const empty = plan({
      code: "",
      event: { ...base.event, criteria: null, recipientField: "", amountField: null },
      sets: base.sets.map((set) => ({ ...set, structure: { ...set.structure, amount: null } })),
      recipients: [],
      approval: { ...base.approval, steps: [] },
      to: "2025-12-31",
    });
    expect(planProblems(empty)).toEqual({
      details: ["code"],
      event: ["criteria", "recipient_field", "amount_field"],
      structure: ["required"],
      recipients: ["recipients"],
      approval: ["approvers"],
      calendar: ["order"],
    });
    // A draft may be as incomplete as this.
    expect(planInputSchema.safeParse(empty).success).toBe(true);
    expect(planProblems(plan({ to: "2028-01-02" }))).toEqual({ calendar: ["too_long"] });
    expect(planProblems(plan({ to: "2028-01-01" }))).toEqual({});
  });
  it("names a product once", () => {
    const [set] = plan().sets;
    if (!set) throw new Error("No set");
    const items = (sets: PlanInput["sets"]) =>
      planProblems(
        plan({
          basis: "items",
          event: { ...plan().event, module: "Invoices", itemsField: "Invoiced_Items" },
          sets,
        }),
      );
    const pen = { id: "1", name: "Pen" };
    expect(items([{ ...set, products: [pen] }, set])).toEqual({});
    expect(
      items([
        { ...set, products: [pen] },
        { ...set, products: [pen] },
      ]),
    ).toEqual({
      structure: ["product_twice"],
    });
    expect(items([set, set])).toEqual({ structure: ["rest_twice"] });
    expect(items([{ ...set, products: [] }])).toEqual({ structure: ["products"] });
  });
  it("has tiers that follow each other", () => {
    const tiers = (
      kind: "tier_flat" | "tier_prorated",
      value: "percent" | "amount",
      ...ends: (number | null)[]
    ) =>
      structureProblem(
        { kind, value, amount: null, tiers: ends.map((upTo) => ({ upTo, value: 5 })) },
        false,
      );
    expect(tiers("tier_flat", "percent", 100, 200, null)).toBeNull();
    expect(tiers("tier_flat", "percent", 200, 100, null)).toBe("tier_order");
    expect(tiers("tier_flat", "percent", 100, 200)).toBe("last_tier_open");
    expect(tiers("tier_flat", "percent", null, 200)).toBe("tiers");
    expect(tiers("tier_prorated", "amount", 100, null)).toBe("last_tier_end");
    expect(tiers("tier_prorated", "amount", 100, 200)).toBeNull();
  });
  it("runs from its first to its last day", () => {
    const state = (today: string, endedOn: string | null = null) =>
      planState({ draft: false, from: "2026-01-10", to: "2026-01-20", endedOn }, today);
    expect(state("2026-01-09")).toBe("scheduled");
    expect(state("2026-01-10")).toBe("active");
    expect(state("2026-01-20")).toBe("active");
    expect(state("2026-01-21")).toBe("ended");
    expect(state("2026-01-15", "2026-01-15")).toBe("ended");
  });
  it("balances changes for as many days as it says", () => {
    const { adjustment } = plan();
    const sale = { eventDay: "2026-01-01", firstApprovedOn: null };
    expect(windowOpen({ adjustment }, sale, "2026-04-01")).toBe(true);
    expect(windowOpen({ adjustment }, sale, "2026-04-02")).toBe(false);
    const late = { adjustment: { ...adjustment, from: "approval" as const } };
    expect(windowOpen(late, sale, "2027-01-01")).toBe(true);
    expect(windowOpen(late, { ...sale, firstApprovedOn: "2026-12-01" }, "2027-03-01")).toBe(true);
    expect(windowOpen(late, { ...sale, firstApprovedOn: "2026-12-01" }, "2027-03-02")).toBe(false);
  });
});

describe("the moment of a sale", () => {
  const record = (Stage: string) =>
    ({
      id: "1",
      fields: { Stage, Amount: 5, Created_Time: "2026-01-01T00:00:00Z" },
    }) as never as RecordData;
  const change = (at: string, apiName: string, old: unknown, value: unknown) =>
    ({
      kind: "fields_updated",
      subject: { module: "Deals", recordId: "1" },
      occurredAt: at,
      changes: [{ apiName, old, new: value }],
    }) as never as RecordHistoryEvent;
  const won = ({ fields }: RecordData) => fields.Stage === "Won";
  // Newest first: the amount changed after the deal was won for the second time.
  const history = [
    change("2026-01-06T00:00:00Z", "Amount", 4, 5),
    change("2026-01-05T00:00:00Z", "Stage", "Lost", "Won"),
    change("2026-01-04T00:00:00Z", "Stage", "Won", "Lost"),
    change("2026-01-03T00:00:00Z", "Stage", "Open", "Won"),
  ];
  it("is when the conditions were met last", () => {
    expect(eventMoment(record("Won"), history, won, "both")).toBe("2026-01-05T00:00:00Z");
    expect(eventMoment(record("Won"), history, won, "edit")).toBe("2026-01-05T00:00:00Z");
    expect(eventMoment(record("Won"), history, won, "create")).toBeNull();
  });
  it("is the creation of a record that always met them", () => {
    const edits = history.slice(0, 1);
    expect(eventMoment(record("Won"), edits, won, "both")).toBe("2026-01-01T00:00:00Z");
    expect(eventMoment(record("Won"), edits, won, "create")).toBe("2026-01-01T00:00:00Z");
    expect(eventMoment(record("Won"), edits, won, "edit")).toBe("2026-01-06T00:00:00Z");
    expect(eventMoment(record("Won"), [], won, "edit")).toBeNull();
  });
});
