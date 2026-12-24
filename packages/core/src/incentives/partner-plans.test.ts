import { describe, expect, it } from "vitest";
import { partnerPaths, planInputSchema, planProblems } from "./model";
import { type PartnerDirectory, partnerEarners } from "./partner-directory";

const PROGRAM = "00000000-0000-4000-8000-000000000001";
const GOLD = "00000000-0000-4000-8000-000000000002";
const plan = {
  name: "Partners",
  code: "P",
  description: "",
  type: "transaction",
  basis: "total",
  event: {
    module: "Deals",
    when: "both",
    criteria: { field: "Stage", comparator: "equal", value: "Closed Won" },
    dateField: null,
    recipientField: "Partner_Company",
    amountField: "Amount",
    itemsField: null,
    itemAmount: "Net_Total",
  },
  adjustment: { days: 30, from: "event", clawback: { kind: "unmet" }, clawbackApproval: true },
  quota: null,
  sets: [
    {
      name: "",
      products: null,
      structure: { kind: "fixed", value: "percent", amount: 5, tiers: [] },
    },
  ],
  recipients: [],
  approval: {
    steps: [{ kind: "user", id: PROGRAM, mode: "any" }],
    method: "all",
    order: "sequential",
    allowSelf: false,
  },
  from: "2026-05-01",
  to: "2026-12-31",
};

describe("plans for partners", () => {
  it("need partners, and people only when they are for people", () => {
    const problems = (changes: object) =>
      planProblems(planInputSchema.parse({ ...plan, ...changes }));
    expect(problems({})).toEqual({ recipients: ["recipients"] });
    expect(problems({ partners: { kind: "program", programId: "", tiers: [] } })).toEqual({
      recipients: ["program"],
    });
    expect(problems({ partners: { kind: "companies", companies: [] } })).toEqual({
      recipients: ["companies"],
    });
    const partners = { kind: "program", programId: PROGRAM, tiers: [GOLD] };
    expect(problems({ partners })).toEqual({});
    const quota = { period: "quarter", measure: "amount", target: { kind: "forecast" } };
    expect(problems({ partners, type: "quota", quota })).toEqual({
      structure: ["forecast_partner"],
    });
    // A plan for people is stored as it always was.
    expect(Object.keys(planInputSchema.parse(plan))).not.toContain("partners");
  });

  it("find the partner in a field of the record or behind its deal", () => {
    const lookup = (apiName: string, module: string) =>
      ({ apiName, dataType: "lookup", lookup: { module } }) as never;
    expect(
      partnerPaths([
        lookup("Account_Name", "Accounts"),
        lookup("Partner_Company", "Partner_Companies"),
        lookup("Deal_Name", "Deals"),
        { apiName: "Amount", dataType: "currency" } as never,
      ]),
    ).toEqual(["Partner_Company", "Deal_Name.Partner_Company"]);
  });

  it("follow companies through merges and ask for the place on the day", () => {
    const directory: PartnerDirectory = {
      rootOf: (id) => (id === "old" ? "new" : id),
      familyOf: (id) => [id],
      isLive: (id) => id === "new" || id === "idle",
      nameOf: () => "",
      placeOn: (id, day) =>
        id === "idle"
          ? "inactive"
          : { programId: PROGRAM, tierId: day < "2026-06-01" ? GOLD : null },
      merged: [],
      programs: new Map([[PROGRAM, { active: false, tiers: new Set([GOLD]) }]]),
      state: "",
    };
    const gold = partnerEarners(
      "partner",
      { kind: "program", programId: PROGRAM, tiers: [GOLD] },
      directory,
    );
    expect(gold.whoIs("old")).toBe("new");
    expect(gold.earns("new", "2026-05-31")).toBe(true);
    expect(gold.earns("new", "2026-06-01")).toBe(false);
    expect(gold.earns("idle", "2026-05-31")).toBe(false);
    // What it earned is still balanced while the program rests.
    expect([gold.open, gold.followed("old"), gold.followed("gone")]).toEqual([false, true, false]);
    const chosen = partnerEarners("partner", { kind: "companies", companies: ["old"] }, directory);
    expect([chosen.open, chosen.earns("new", "2026-06-01"), chosen.followed("idle")]).toEqual([
      true,
      true,
      false,
    ]);
  });
});
