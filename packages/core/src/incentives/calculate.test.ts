import { describe, expect, it } from "vitest";
import { approvalView, type Decision, earningOf, settle } from "./calculate";
import type { Approval, Structure } from "./model";
import { Ratio } from "./ratio";

const structure = (changes: Partial<Structure>): Structure => ({
  kind: "fixed",
  value: "percent",
  amount: null,
  tiers: [],
  ...changes,
});
/** 5 % to 10,000, 7 % to 50,000 and 10 % above. */
const RATES = [
  { upTo: 10_000, value: 5 },
  { upTo: 50_000, value: 7 },
  { upTo: null, value: 10 },
];
const earn = (kind: Structure["kind"], base: number, tiers: Structure["tiers"] = RATES) =>
  earningOf({ structure: structure({ kind, tiers }), base, places: 2 }).amount;

describe("exact fractions", () => {
  it("add what floating point cannot", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(Ratio.sum([0.1, 0.2]).round(20)).toBe(0.3);
    expect(Ratio.of(1).over(3).times(3).compare(1)).toBe(0);
    expect(Ratio.of("12345678901234567890.123456").minus("12345678901234567890").round(6)).toBe(
      0.123456,
    );
    expect(Ratio.of(1e21).plus(1e-7).minus(1e21).round(7)).toBe(1e-7);
  });
  it("round half away from zero on both sides", () => {
    expect(Ratio.of(1.005).round(2)).toBe(1.01);
    expect(Ratio.of(-1.005).round(2)).toBe(-1.01);
    expect(Ratio.of(2.5).round(0)).toBe(3);
    expect(Ratio.of(0.004).round(2)).toBe(0);
    expect(Object.is(Ratio.of(-0.004).round(2), 0)).toBe(true);
    expect(() => Ratio.of(Number.NaN)).toThrow(RangeError);
    expect(() => Ratio.of(1).over(0)).toThrow(RangeError);
  });
});

describe("what a sale earns", () => {
  it("is a share or an amount in a fixed structure", () => {
    const share = structure({ amount: 2.5 });
    expect(earningOf({ structure: share, base: 1234.5, places: 2 }).amount).toBe(30.86);
    expect(earningOf({ structure: share, base: 0, places: 2 }).amount).toBe(0);
    expect(earningOf({ structure: share, base: -100, places: 2 }).amount).toBe(0);
    const amount = structure({ value: "amount", amount: 150 });
    // A fixed amount for a sale does not ask how much was sold.
    expect(earningOf({ structure: amount, base: 0, places: 2 }).amount).toBe(150);
    expect(earningOf({ structure: amount, base: 900, times: 3, places: 2 }).amount).toBe(450);
    expect(earningOf({ structure: amount, base: 900, times: 0, places: 2 }).amount).toBe(0);
  });
  it("takes the rate of the reached tier for the whole amount", () => {
    expect(earn("tier_flat", 9_999.99)).toBe(500);
    expect(earn("tier_flat", 10_000)).toBe(700);
    expect(earn("tier_flat", 40_000)).toBe(2_800);
    expect(earn("tier_flat", 60_000)).toBe(6_000);
  });
  it("pays each slice its own rate in a marginal structure", () => {
    expect(earn("tier_marginal", 10_000)).toBe(500);
    // 500 + 30,000 of the second tier at 7 %.
    expect(earn("tier_marginal", 40_000)).toBe(2_600);
    // 500 + 2,800 + 10,000 at 10 %.
    expect(earn("tier_marginal", 60_000)).toBe(4_300);
  });
  it("explains the slices", () => {
    const { parts } = earningOf({
      structure: structure({ kind: "tier_marginal", tiers: RATES }),
      base: 40_000,
      places: 2,
    });
    expect(parts).toEqual([
      { from: 0, to: 10_000, used: 10_000, value: 5, amount: 500 },
      { from: 10_000, to: 50_000, used: 30_000, value: 7, amount: 2_100 },
    ]);
  });
  it("pays amounts whole or by the used part of a tier", () => {
    const tiers = [
      { upTo: 10_000, value: 100 },
      { upTo: 40_000, value: 250 },
    ];
    const paid = (kind: Structure["kind"], base: number) =>
      earningOf({
        structure: structure({ kind, value: "amount", tiers }),
        base,
        places: 2,
      }).amount;
    expect(paid("tier_flat", 20_000)).toBe(250);
    expect(paid("tier_marginal", 20_000)).toBe(350);
    // A third of the second tier: 250 / 30,000 * 10,000 = 83.333...
    expect(paid("tier_prorated", 20_000)).toBe(183.33);
    expect(paid("tier_prorated", 40_000)).toBe(350);
    // Above the last tier nothing more is earned.
    expect(paid("tier_prorated", 90_000)).toBe(350);
  });
  it("rounds once, not every slice", () => {
    const tiers = [
      { upTo: 1, value: 0.4 },
      { upTo: 2, value: 0.4 },
      { upTo: null, value: 0.4 },
    ];
    const { amount, parts } = earningOf({
      structure: structure({ kind: "tier_marginal", tiers }),
      base: 3,
      places: 2,
    });
    expect(parts.map((part) => part.amount)).toEqual([0, 0, 0]);
    expect(amount).toBe(0.01);
  });
  it("keeps the decimals of the currency", () => {
    const share = structure({ amount: 2.5 });
    expect(earningOf({ structure: share, base: 1234, places: 0 }).amount).toBe(31);
    expect(earningOf({ structure: share, base: 1234.567, places: 3 }).amount).toBe(30.864);
  });
  it("reads tiers of a quota as percentages of the target", () => {
    const tiers = [
      { upTo: 50, value: 0 },
      { upTo: 100, value: 4 },
      { upTo: null, value: 6 },
    ];
    const quota = (kind: Structure["kind"], base: number) =>
      earningOf({ structure: structure({ kind, tiers }), base, target: 20_000, places: 2 }).amount;
    expect(quota("tier_flat", 9_999)).toBe(0);
    expect(quota("tier_flat", 10_000)).toBe(400);
    expect(quota("tier_flat", 25_000)).toBe(1_500);
    // 10,000 at 4 % and 5,000 at 6 %.
    expect(quota("tier_marginal", 25_000)).toBe(700);
    const fixed = structure({ value: "amount", amount: 1_000 });
    expect(earningOf({ structure: fixed, base: 19_999, target: 20_000, places: 2 }).amount).toBe(0);
    expect(earningOf({ structure: fixed, base: 20_000, target: 20_000, places: 2 }).amount).toBe(
      1_000,
    );
  });
});

describe("settling", () => {
  it("books the difference and nothing the second time", () => {
    expect(settle(700, { standing: 0, refused: 0 }, 2)).toEqual({ amount: 700, refused: 0 });
    expect(settle(700, { standing: 700, refused: 0 }, 2)).toEqual({ amount: 0, refused: 0 });
    expect(settle(500.1, { standing: 700, refused: 0 }, 2)).toEqual({
      amount: -199.9,
      refused: 0,
    });
    expect(settle(0, { standing: 500.1, refused: 0 }, 2)).toEqual({ amount: -500.1, refused: 0 });
  });
  it("does not ask again for what was refused", () => {
    const refused = { standing: 0, refused: 700 };
    expect(settle(700, refused, 2)).toEqual({ amount: 0, refused: 700 });
    expect(settle(900, refused, 2)).toEqual({ amount: 0, refused: 900 });
    expect(settle(0, refused, 2)).toEqual({ amount: 0, refused: 0 });
    // A refused deduction, and then a sale that is worth more than ever.
    expect(settle(800, { standing: 700, refused: -200 }, 2)).toEqual({ amount: 100, refused: 0 });
  });
});

describe("approval", () => {
  const step = (id: string, mode: "any" | "all" = "any") => ({ kind: "user" as const, id, mode });
  const approval = (changes: Partial<Approval> = {}): Approval => ({
    steps: [step("a"), step("b")],
    method: "all",
    order: "sequential",
    allowSelf: false,
    ...changes,
  });
  const say = (
    stepIndex: number,
    seat: string,
    decision: Decision["decision"] = "approve",
    changes: Partial<Decision> = {},
  ): Decision => ({
    round: 1,
    step: stepIndex,
    seat,
    actor: seat,
    decision,
    delegateTo: null,
    ...changes,
  });
  const states = (view: ReturnType<typeof approvalView>) =>
    view.seats.map(({ holder, state }) => `${holder}:${state}`);

  it("goes step by step or asks everybody at once", () => {
    const people = [["a"], ["b"]];
    const start = approvalView(approval(), people, [], "me", []);
    expect(states(start)).toEqual(["a:open", "b:waiting"]);
    const next = approvalView(approval(), people, [say(0, "a")], "me", []);
    expect([next.status, ...states(next)]).toEqual(["open", "a:approved", "b:open"]);
    const last = approvalView(approval(), people, [say(0, "a"), say(1, "b")], "me", []);
    expect(last.status).toBe("approved");
    const parallel = approvalView(approval({ order: "parallel" }), people, [], "me", []);
    expect(states(parallel)).toEqual(["a:open", "b:open"]);
    const second = approvalView(approval({ order: "parallel" }), people, [say(1, "b")], "me", []);
    expect([second.status, ...states(second)]).toEqual(["open", "a:open", "b:approved"]);
  });
  it("is over with one word when anyone may decide, and with every refusal", () => {
    const any = approvalView(approval({ method: "any" }), [["a"], ["b"]], [say(1, "b")], "me", []);
    expect([any.status, ...states(any)]).toEqual(["approved", "a:skipped", "b:approved"]);
    const no = approvalView(approval(), [["a"], ["b"]], [say(0, "a", "reject")], "me", []);
    expect([no.status, ...states(no)]).toEqual(["rejected", "a:rejected", "b:skipped"]);
  });
  it("asks one or all members of a role", () => {
    const people = [["a", "b"]];
    const one = approval({ steps: [step("role")] });
    expect(approvalView(one, people, [say(0, "a")], "me", []).status).toBe("approved");
    const all = approval({ steps: [step("role", "all")] });
    expect(approvalView(all, people, [say(0, "a")], "me", []).status).toBe("open");
    expect(approvalView(all, people, [say(0, "a"), say(0, "b")], "me", []).status).toBe("approved");
  });
  it("keeps recipients away from their own incentive", () => {
    const people = [["me", "b"], ["me"]];
    const view = approvalView(approval(), people, [], "me", ["me", "boss"]);
    expect(states(view)).toEqual(["b:open", "boss:waiting"]);
    const self = approvalView(approval({ allowSelf: true }), people, [], "me", ["boss"]);
    expect(states(self)).toEqual(["me:open", "b:open", "me:waiting"]);
  });
  it("never passes a step that nobody can decide", () => {
    const view = approvalView(approval({ steps: [step("a", "all")] }), [["me"]], [], "me", ["me"]);
    expect(view).toEqual({ status: "open", seats: [] });
  });
  it("follows a seat that was handed on", () => {
    const handed = say(0, "a", "delegate", { delegateTo: "c" });
    const view = approvalView(approval(), [["a"], ["b"]], [handed], "me", []);
    expect(states(view)).toEqual(["c:open", "b:waiting"]);
    const done = approvalView(
      approval(),
      [["a"], ["b"]],
      [handed, say(0, "a", "approve", { actor: "c" })],
      "me",
      [],
    );
    expect(states(done)).toEqual(["c:approved", "b:open"]);
  });
  it("keeps the word of somebody who left the role since", () => {
    const view = approvalView(approval(), [["x"], ["b"]], [say(0, "a")], "me", []);
    expect([view.status, ...states(view)]).toEqual(["open", "x:skipped", "b:open"]);
  });
});
