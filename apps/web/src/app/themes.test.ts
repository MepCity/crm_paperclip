import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { choicesOf } from "@/lib/display/model";

const directory = dirname(fileURLToPath(import.meta.url));
const read = (name: string) =>
  readFileSync(resolve(directory, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const declarations = (css: string) =>
  [...css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+);/g)].map(
    ([, name = "", value = ""]) => [name, value.trim().replace(/\s+/g, " ")] as const,
  );
const themes = read("themes.css");
const day = new Map(declarations(read("tokens.css")));

/** Declarations of the rules whose selector contains the text. */
function rule(selector: string): Map<string, string> {
  const found = [...themes.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head = ""]) =>
    head.includes(selector),
  );
  expect(found.length, selector).toBeGreaterThan(0);
  return new Map(found.flatMap(([, , body = ""]) => declarations(body)));
}

/** Splits at the commas that stand outside brackets. */
function parts(text: string): string[] {
  const out = [""];
  let depth = 0;
  for (const letter of text) {
    if (letter === "(") depth += 1;
    if (letter === ")") depth -= 1;
    if (letter === "," && !depth) out.push("");
    else out[out.length - 1] += letter;
  }
  return out.map((one) => one.trim());
}
/** The value by day and by night; a shadow has the choice inside it. */
const sides = (value: string): [string, string] => {
  const start = value.indexOf("light-dark(");
  if (start < 0) return [value, value];
  let end = start + "light-dark".length;
  for (let depth = 0; end < value.length; end += 1) {
    if (value[end] === "(") depth += 1;
    if (value[end] === ")") depth -= 1;
    if (!depth) break;
  }
  const around = (one: string) => value.slice(0, start) + one + value.slice(end + 1);
  const [light = "", dark = ""] = parts(value.slice(start + "light-dark(".length, end));
  return [around(light), around(dark)];
};

type Rgb = [number, number, number];
/** Linear light of a colour; only the notations the tokens use. */
function linear(value: string): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex)
    return [0, 2, 4].map((at) => {
      const one = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4;
    }) as Rgb;
  const [l = 0, c = 0, h = 0] = (/^oklch\((.*)\)$/.exec(value)?.[1] ?? "")
    .replace(/calc\(([\d.]+) \* ([\d.]+)\)/g, (_, a, b) => String(Number(a) * Number(b)))
    .split(/\s+/)
    .map((one) => (one.endsWith("%") ? Number.parseFloat(one) / 100 : Number(one)));
  if (!l) throw new Error(`Unknown colour ${value}`);
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ].map((one) => Math.min(1, Math.max(0, one))) as Rgb;
}
function contrast(a: string, b: string): number {
  const light = (value: string) => {
    const [red, green, blue] = linear(value);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05;
  };
  const [low = 1, high = 1] = [light(a), light(b)].sort((one, two) => one - two);
  return high / low;
}

/** What a colour looks like at this opacity on a ground; a browser mixes the encoded values. */
function blend(value: string, ground: string, opacity: number): string {
  const encoded = (one: string) =>
    linear(one).map((part) => {
      const kept = Math.min(1, Math.max(0, part));
      return kept <= 0.0031308 ? kept * 12.92 : 1.055 * kept ** (1 / 2.4) - 0.055;
    });
  const under = encoded(ground);
  return `#${encoded(value)
    .map((part, index) =>
      Math.round((part * opacity + (under[index] ?? 0) * (1 - opacity)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const night = rule("html[data-mode]");

/** The colour of a token for a look, with `var()` followed to its end. */
function colour(name: string, side: 0 | 1, ...layers: Map<string, string>[]): string {
  let value = `var(${name})`;
  for (let step = 0; step < 20 && value.includes("var("); step += 1)
    value = value.replace(/var\((--[a-z0-9-]+)\)/g, (_, one) => {
      const found = [...layers]
        .reverse()
        .find((layer) => layer.has(one))
        ?.get(one);
      const known = found ?? night.get(one) ?? day.get(one);
      if (!known) throw new Error(`No value for ${one}`);
      return sides(known)[side];
    });
  return value.trim();
}

test("by day every token keeps the value it has without a choice", () => {
  for (const [name, value] of night)
    if (day.has(name)) expect(sides(value)[0], name).toBe(day.get(name));
});

test("every colour has a value for the night", () => {
  const missing = [...day.keys()].filter((name) => name.startsWith("--color-") && !night.has(name));
  // A token that points to another one follows it.
  expect(missing.filter((name) => !day.get(name)?.startsWith("var("))).toEqual([]);
});

/** Text and the grounds it stands on, with the least contrast of WCAG AA. */
const TEXTS: readonly (readonly [string, readonly string[]])[] = [
  [
    "--color-text",
    [
      "--color-surface",
      "--color-bg",
      "--color-surface-hover",
      "--color-surface-selected",
      "--color-calendar-month-entry-bg",
      "--color-card-table-stripe",
    ],
  ],
  ["--color-text-strong", ["--color-surface", "--color-surface-active"]],
  [
    "--color-text-muted",
    [
      "--color-surface",
      "--color-bg",
      "--color-surface-muted",
      "--color-calendar-month-entry-bg",
      "--color-card-table-stripe",
    ],
  ],
  ["--color-primary", ["--color-surface", "--color-bg"]],
  [
    "--color-primary-hover",
    ["--color-bg", "--color-surface-selected", "--color-list-row-hover-activities"],
  ],
  [
    "--color-primary-text",
    ["--color-primary", "--color-primary-gradient-start", "--color-primary-gradient-end"],
  ],
  ["--color-danger", ["--color-surface", "--color-bg"]],
  ["--color-danger-text", ["--color-danger"]],
  ["--color-success", ["--color-surface"]],
  ["--color-form-error", ["--color-surface"]],
  ["--color-chat-ink-faint", ["--color-surface"]],
  ["--color-rail-text", ["--color-rail-surface", "--color-rail-surface-raised"]],
  [
    "--color-rail-danger",
    ["--color-rail-surface", "--color-rail-surface-raised", "--color-rail-item-active"],
  ],
  ["--color-rail-item-active-text", ["--color-rail-item-active"]],
];

describe("contrast", () => {
  const looks = [
    ["night", new Map<string, string>()] as const,
    ...choicesOf("color")
      .slice(1)
      .map(
        (color) =>
          [
            color,
            new Map([
              ...rule("html[data-theme-color] "),
              ...rule('html[data-theme-color]:not([data-menu="lite"])'),
              ...rule(`html[data-theme-color="${color}"]`),
            ]),
          ] as const,
      ),
  ];
  test.each(looks)("texts reach 4.5:1 at night with %s", (_, layer) => {
    for (const [text, grounds] of TEXTS)
      for (const ground of grounds)
        expect(
          contrast(colour(text, 1, layer), colour(ground, 1, layer)),
          `${text} on ${ground}`,
        ).toBeGreaterThanOrEqual(4.5);
  });
  test.each(looks.slice(1))("coloured texts and buttons reach 4.5:1 by day with %s", (_, layer) => {
    for (const [text, grounds] of TEXTS.filter(([name]) => /primary|rail/.test(name)))
      for (const ground of grounds)
        expect(
          contrast(colour(text, 0, layer), colour(ground, 0, layer)),
          `${text} on ${ground}`,
        ).toBeGreaterThanOrEqual(4.5);
  });
  test("our own text colours reach 4.5:1 by day where they stand", () => {
    // A label on a tenth of its own colour, above the page or a panel.
    const tint = (name: string, ground: string) => {
      const [one, two] = [colour(name, 0), colour(ground, 0)];
      const mixed = [1, 3, 5].map((at) =>
        Math.round(
          Number.parseInt(one.slice(at, at + 2), 16) * 0.1 +
            Number.parseInt(two.slice(at, at + 2), 16) * 0.9,
        )
          .toString(16)
          .padStart(2, "0"),
      );
      return `#${mixed.join("")}`;
    };
    for (const ground of ["--color-surface", "--color-bg"]) {
      for (const [text, base] of [
        ["--color-success-hover", "--color-success"],
        ["--color-warning", "--color-warning"],
        ["--color-danger", "--color-danger"],
        ["--color-primary-hover", "--color-primary"],
      ] as const)
        expect(contrast(colour(text, 0), tint(base, ground)), text).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour("--color-primary-hover", 0), colour(ground, 0))).toBeGreaterThan(4.5);
    }
    expect(
      contrast(colour("--color-approval-quiet", 0), colour("--color-surface", 0)),
    ).toBeGreaterThanOrEqual(4.5);
  });
  test("hovered record links and the selected alphabet option stay readable in the default palette", () => {
    for (const side of [0, 1] as const) {
      for (const [file, ground] of [
        ["../components/records/list/module-list-page.css", "--color-surface-selected"],
        ["../components/ui/alphabet-filter.css", "--color-surface-selected"],
        ["../components/records/list/module-list-page.css", "--color-list-row-hover-activities"],
      ] as const) {
        const selector = file.includes("alphabet")
          ? ".alphabet-option[data-selected]"
          : '[data-part="row"]:hover a:not(.activity-ribbon)';
        const ruleBody = read(file).split(`${selector} {`)[1]?.split("}")[0];
        const ink = ruleBody?.match(/\bcolor: var\((--[a-z-]+)\);/)?.[1];
        expect(ink).toBeDefined();
        expect(contrast(colour(ink ?? "", side), colour(ground, side))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  test("frames of fields and the focus ring reach 3:1 at night", () => {
    for (const name of ["--color-control-border", "--color-focus-ring"])
      expect(contrast(colour(name, 1), colour("--color-surface", 1)), name).toBeGreaterThanOrEqual(
        3,
      );
  });
  test("a light menu stays readable by day", () => {
    const lite = rule('html[data-menu="lite"]');
    expect(
      contrast(colour("--color-rail-text", 0, lite), colour("--color-rail-surface", 0, lite)),
    ).toBeGreaterThanOrEqual(4.5);
    for (const ground of [
      "--color-rail-surface",
      "--color-rail-surface-raised",
      "--color-rail-item-active",
    ])
      expect(
        contrast(colour("--color-rail-danger", 0, lite), colour(ground, 0, lite)),
        `lite --color-rail-danger on ${ground}`,
      ).toBeGreaterThanOrEqual(4.5);
  });
  test("calendar weekend colours reach 4.5:1 and stay recognisably red in light and dark themes", () => {
    const isRed = (value: string) => {
      const [r, g, b] = linear(value);
      return r > g && r > b && r - Math.max(g, b) >= 0.1;
    };
    const lite = rule('html[data-menu="lite"]');
    const railGrounds = [
      "--color-rail-surface",
      "--color-rail-surface-raised",
      "--color-rail-item-active",
    ] as const;
    const pageGrounds = ["--color-surface", "--color-bg", "--color-surface-hover"] as const;
    for (const side of [0, 1] as const) {
      const danger = colour("--color-danger", side);
      expect(isRed(danger), `--color-danger side ${side}: ${danger}`).toBe(true);
      for (const ground of pageGrounds)
        expect(
          contrast(danger, colour(ground, side)),
          `--color-danger on ${ground} (side ${side})`,
        ).toBeGreaterThanOrEqual(4.5);
      for (const [label, layer] of [
        ["default", new Map<string, string>()],
        ["lite", lite],
        ...looks.slice(1),
      ] as const) {
        const railDanger = colour("--color-rail-danger", side, layer);
        expect(isRed(railDanger), `${label} --color-rail-danger side ${side}: ${railDanger}`).toBe(
          true,
        );
        for (const ground of railGrounds)
          expect(
            contrast(railDanger, colour(ground, side, layer)),
            `${label} --color-rail-danger on ${ground} (side ${side})`,
          ).toBeGreaterThanOrEqual(4.5);
        // The days of the neighbouring months are drawn at 75%.
        const ground = colour("--color-rail-surface", side, layer);
        const faded = blend(railDanger, ground, 0.75);
        expect(
          contrast(faded, ground),
          `${label} faded weekend day (side ${side})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  test("standard form errors and product initials meet text contrast in both themes", () => {
    for (const side of [0, 1] as const) {
      expect(
        contrast(colour("--color-form-error", side), colour("--color-surface", side)),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(colour("--color-text-strong", side), colour("--color-record-initial", side)),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  test.each(choicesOf("errorColor").slice(1))(
    "%s errors are readable by day and by night",
    (color) => {
      const layer = rule(`html[data-error-color="${color}"]`);
      for (const side of [0, 1] as const)
        expect(
          contrast(colour("--color-form-error", side, layer), colour("--color-surface", side)),
        ).toBeGreaterThanOrEqual(4.5);
    },
  );
});

test("nothing changes without a choice: every rule needs an attribute of a setting", () => {
  const heads = [...themes.matchAll(/([^{}]+)\{/g)]
    .map(([, head = ""]) => head.trim())
    .filter((head) => head && !head.startsWith("@"));
  for (const head of heads)
    expect(head).toMatch(
      /html(?::is\()?\[data-|data-theme-swatch|data-error-color-swatch|data-mandatory-only/,
    );
});
