import { describe, expect, it } from "vitest";
import { formatDateTime, formatNumber, formatOptionsFromOrganization, formatTime } from "./index";
import { DOTTED_DAY_FIRST_FORMAT } from "./organization";
import {
  countryFormats,
  countryOptions,
  formatPersonName,
  NAME_ORDER_IDS,
  personNameSortKey,
  withoutSalutation,
  withPersonalFormat,
} from "./personal";

const organization = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
const instant = "2026-11-25T18:05:00Z";

describe("withPersonalFormat", () => {
  it("keeps the organization's values where the person chose nothing", () => {
    expect(withPersonalFormat(organization, null)).toBe(organization);
    const same = withPersonalFormat(organization, {
      datePattern: null,
      clock: null,
      numberFormat: null,
    });
    expect(formatDateTime(instant, same)).toBe("25.11.2026 9:05 PM");
    expect(formatNumber(1234.5, same)).toBe("1.234,5");
  });

  it("puts each chosen format over the organization's", () => {
    const personal = withPersonalFormat(organization, {
      datePattern: "yyyy-MM-dd",
      clock: 24,
      numberFormat: "comma-dot",
    });
    expect(formatDateTime(instant, personal)).toBe("2026-11-25 21:05");
    expect(formatTime(instant, personal)).toBe("21:05");
    expect(formatNumber(1234.5, personal)).toBe("1,234.5");
  });
});

describe("countryFormats", () => {
  it("suggests what is usual in the country", () => {
    expect(countryFormats("TR")).toEqual({
      datePattern: "dd.MM.yyyy",
      clock: 24,
      numberFormat: "dot-comma",
    });
    expect(countryFormats("US")).toEqual({
      datePattern: "MM/dd/yyyy",
      clock: 12,
      numberFormat: "comma-dot",
    });
    expect(countryFormats("FR").numberFormat).toBe("space-comma");
    expect(countryFormats("CH").numberFormat).toBe("apostrophe-dot");
    expect(countryFormats("SE").datePattern).toBe("yyyy-MM-dd");
  });

  it("maps every listed country onto an offered format", () => {
    for (const { code } of countryOptions("en")) expect(() => countryFormats(code)).not.toThrow();
  });
});

describe("the name of a person", () => {
  it("loses its salutation in the order it is shown in, whatever the parts are", () => {
    const words = ["X", "Y", "X Y", "", "-None-"];
    for (const nameOrder of NAME_ORDER_IDS)
      for (const salutation of words)
        for (const first of words)
          for (const last of words) {
            const parts = { salutation, first, last };
            const bare = formatPersonName({ first, last }, nameOrder);
            const name = formatPersonName(parts, nameOrder);
            expect(withoutSalutation(name, parts, nameOrder)).toBe(bare || name);
          }
  });

  it("takes a name for no choice only where the salutation is asked for", () => {
    const parts = { salutation: "-None-", first: "Ada", last: "-None-" };
    expect(formatPersonName(parts)).toBe("Ada -None-");
    expect(formatPersonName({ last: "-None-" }, "last-first-salutation")).toBe("-None-");
    expect(personNameSortKey(parts, "last-first")).toBe("-None- Ada");
  });
});
