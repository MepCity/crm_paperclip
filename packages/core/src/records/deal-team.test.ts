import { describe, expect, it } from "vitest";
import {
  creditsOf,
  type DealTeamSettings,
  divideAmount,
  listedAccess,
  percentFor,
  type TeamMember,
  teamLines,
  teamMemberSchema,
  teamRows,
} from "./deal-team";
import { Decimal } from "./decimal";

const both: DealTeamSettings["splits"] = { revenue: true, overlay: true };
const member = (user: string, rest: Partial<TeamMember> = {}): TeamMember => ({
  ...{ user, role: "sales", access: "read", revenue: null, overlay: null },
  ...{ by: "admin", at: "2026-01-01T00:00:00.000Z" },
  ...rest,
});
const total = ({ shares, owner }: ReturnType<typeof divideAmount>) =>
  Decimal.sum([...shares, owner]).round(16);

describe("dividing the amount of a deal", () => {
  it.each([
    // total, percents, decimals, shares, owner
    [1000, [25, 10], 2, [250, 100], 650],
    [100, [33.33, 33.33], 2, [33.33, 33.33], 33.34],
    // Three equal thirds of a cent: the later ones pay for the rounding.
    [0.01, [50, 50], 2, [0.01, 0], 0],
    [0.05, [50, 50], 2, [0.03, 0.02], 0],
    [0.02, [33.33, 33.33, 33.34], 2, [0.01, 0, 0.01], 0],
    [100, [100], 2, [100], 0],
    [1001, [50], 0, [501], 500],
    // An amount that is finer than its currency keeps its own decimals.
    [10.005, [50], 2, [5.003], 5.002],
    [-100, [33.33], 2, [-33.33], -66.67],
    [0, [40], 2, [0], 0],
    [500, [], 2, [], 500],
    [500, [0, 20], 2, [0, 100], 400],
    // As fine or as large as a number can be: these once never came to an end.
    [1000 / 3, [100], 2, [1000 / 3], 0],
    [100 / 7, [50, 50], 2, [7.142857142857143, 7.142857142857143], 0],
    [1_234_567_890_123_456, [50, 50], 2, [617_283_945_061_728, 617_283_945_061_728], 0],
    [1_234_567_890_123_456, [100], 2, [1_234_567_890_123_456], 0],
  ])("divides %d by %j", (amount, percents, places, shares, owner) => {
    const divided = divideAmount(amount, percents, places);
    expect(divided).toEqual({ shares, owner });
    expect(total(divided)).toBe(amount);
  });

  it("always adds up to the amount and never turns a share around", () => {
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % max;
    };
    for (let run = 0; run < 2000; run++) {
      const places = [0, 2, 3][random(3)] ?? 2;
      const amount = Decimal.of(random(10_000_000)).dividedBy(10 ** places, places);
      let left = 10_000;
      const percents = Array.from({ length: random(6) }, () => {
        const next = random(left + 1);
        left -= next;
        return Decimal.of(next).dividedBy(100, 2);
      });
      if (run % 3 === 0 && percents.length) percents.push(Decimal.of(left).dividedBy(100, 2));
      const divided = divideAmount(amount, percents, places);
      expect(total(divided)).toBe(amount);
      expect(divided.owner).toBeGreaterThanOrEqual(0);
      for (const [index, share] of divided.shares.entries()) {
        expect(share).toBeGreaterThanOrEqual(0);
        const exact = (amount * (percents[index] ?? 0)) / 100;
        expect(Math.abs(share - exact)).toBeLessThanOrEqual(1.01 / 10 ** places);
      }
    }
  });

  it("brings an amount that was entered back to the cent", () => {
    for (const [amount, of] of [
      [1, 3],
      [33.33, 100],
      [0.01, 9_999_999.99],
      [123_456.78, 7_654_321.09],
      [99.99, 100],
    ] as const) {
      const percent = percentFor(amount, of);
      expect(percent).toBeLessThanOrEqual(100);
      expect(divideAmount(of, [percent], 2).shares).toEqual([amount]);
    }
    expect(percentFor(100, 100)).toBe(100);
  });
});

describe("the lines of a team", () => {
  const base = { owner: "ann", amount: 1000, places: 2 };

  it("lists people without shares while there is no split", () => {
    const lines = teamLines({
      ...{ ...base, splits: { revenue: false, overlay: false } },
      members: [member("bob", { revenue: 20 })],
    });
    expect(lines).toEqual([
      {
        user: "bob",
        role: "sales",
        access: "read",
        split: null,
        by: null,
        percent: null,
        amount: null,
      },
    ]);
  });

  it("gives the owner the rest of the revenue and leaves the overlay to the members", () => {
    const lines = teamLines({
      ...{ ...base, splits: both },
      members: [
        member("bob", { revenue: 20, overlay: { by: "amount", value: 75 } }),
        member("cem", { overlay: { by: "percent", value: 150 } }),
      ],
    });
    expect(lines.map((line) => [line.user, line.split, line.percent, line.amount])).toEqual([
      ["ann", "revenue", 80, 800],
      ["bob", "revenue", 20, 200],
      ["bob", "overlay", null, 75],
      ["cem", "overlay", 150, 1500],
    ]);
  });

  it("knows no amounts of a deal without one, but the fixed ones", () => {
    const lines = teamLines({
      ...{ ...base, amount: null, splits: both },
      members: [member("bob", { revenue: 20, overlay: { by: "amount", value: 75 } })],
    });
    expect(lines.map(({ amount }) => amount)).toEqual([null, null, 75]);
  });

  it("puts somebody without a share in the split that counts, with nothing", () => {
    const lines = teamLines({ ...{ ...base, splits: both }, members: [member("bob")] });
    expect(lines.map((line) => [line.user, line.split, line.percent])).toEqual([
      ["ann", "revenue", 100],
      ["bob", "revenue", 0],
    ]);
  });

  it("tells the access of a member from a deal that was read, never from the owner's row", () => {
    const fields = {
      Deal_Team__s: teamRows(
        teamLines({
          ...{ ...base, splits: both },
          members: [member("bob", { revenue: 1 }), member("cem", { access: "read_write" })],
        }),
      ),
    };
    expect(listedAccess("Deals", fields, "bob")).toBe("read");
    expect(listedAccess("Deals", fields, "cem")).toBe("read_write");
    expect(listedAccess("Deals", fields, "ann")).toBeNull();
    expect(listedAccess("Deals", fields, "eve")).toBeNull();
    expect(listedAccess("Leads", fields, "bob")).toBeNull();
  });
});

describe("credits for a forecast", () => {
  const deal = {
    id: "1",
    fields: {
      Deal_Team__s: teamRows(
        teamLines({
          ...{ owner: "ann", amount: 100, places: 2, splits: both },
          members: [
            member("bob", { revenue: 33.33, overlay: { by: "amount", value: 10 } }),
            member("cem", { revenue: 0, overlay: { by: "percent", value: 50 } }),
          ],
        }),
      ),
    },
  };
  const options = { places: 2, fixed: (amount: number) => amount * 30 };

  it("divides exactly the value it is given", () => {
    expect(creditsOf(deal, "revenue", 3000.01, options)).toEqual([
      { user: "ann", value: 2000.11 },
      { user: "bob", value: 999.9 },
    ]);
  });

  it("converts a fixed overlay and takes the others from the value", () => {
    expect(creditsOf(deal, "overlay", 3000, options)).toEqual([
      { user: "bob", value: 300 },
      { user: "cem", value: 1500 },
    ]);
  });
});

describe("what can be entered for a member", () => {
  const input = { user: "bob", role: "sales", access: "read" };
  it.each([
    [{ ...input, revenue: { by: "percent", value: 12.34 } }, true],
    [{ ...input, revenue: null, overlay: { by: "amount", value: 5 } }, true],
    [{ ...input, revenue: { by: "percent", value: 12.345 } }, false],
    [{ ...input, revenue: { by: "percent", value: -1 } }, false],
    [{ ...input, overlay: { by: "amount", value: -1 } }, false],
    [{ ...input, overlay: { by: "percent", value: 1000.01 } }, false],
    [{ ...input, access: "read_write_delete" }, false],
    [{ ...input, by: "somebody" }, false],
  ])("%j: %s", (value, fits) => {
    expect(teamMemberSchema.safeParse(value).success).toBe(fits);
  });
});
