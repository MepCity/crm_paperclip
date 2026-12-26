import { describe, expect, it } from "vitest";
import { compare, SANDBOX_ID_OFFSET, withNeeds } from "./diff";
import { fingerprint, type Item, itemId } from "./items";
import { marked } from "./marks";

const SALT = "salt";
const item = (kind: string, key: string, row: object, more: Partial<Item> = {}): Item => ({
  kind,
  key,
  module: null,
  name: key,
  value: { row: { id: key, ...row } } as Item["value"],
  ...more,
});
const field = (apiName: string): Item => ({
  kind: "field",
  key: `Leads:${apiName}-id`,
  module: "Leads",
  name: apiName,
  value: { field: { id: `${apiName}-id`, apiName, lifecycle: "active" }, patch: null },
});
const items = (...list: Item[]) => new Map(list.map((one) => [itemId(one), one]));
const run = (base: Item[], sandbox: Item[], production: Item[], pages: string[] | null = null) =>
  compare({
    baseline: new Map(base.map((one) => [itemId(one), fingerprint(one, SALT)])),
    sandbox: items(...sandbox),
    production: items(...production),
    salt: SALT,
    pages: pages && new Set(pages),
  });
const query = (key: string, text: string) => item("query", key, { text });

describe("comparison of a sandbox with production", () => {
  it("tells changes of the sandbox from those of production", () => {
    const [a, b] = [query("a", "1"), query("b", "1")];
    // Only production changed `b`: that is no change of the sandbox.
    expect(run([a, b], [query("a", "2"), b], [a, query("b", "2")])).toMatchObject([
      { id: "query/a", action: "changed", conflict: false, parts: ["text"] },
    ]);
    expect(run([a], [query("a", "2")], [query("a", "3")])).toMatchObject([{ conflict: true }]);
    // Both made the same change: nothing is left to do.
    expect(run([a], [query("a", "2")], [query("a", "2")])).toEqual([]);
  });

  it("ignores who touched an item and when", () => {
    const old = item("query", "a", { text: "1", revision: 1, updated_at: "x" });
    expect(
      run([old], [item("query", "a", { text: "1", revision: 7, updated_at: "y" })], [old]),
    ).toEqual([]);
  });

  it("needs the new field a rule names, and what that needs", () => {
    const rule = item("workflow_rule", "r", { criteria: "Channel" }, { module: "Leads" });
    const button = item("custom_button", "b", { rule: "r" });
    const changes = run([], [field("Channel"), rule, button], []);
    const of = (id: string) => changes.find((change) => change.id === id);
    expect(of("workflow_rule/r")?.needs).toEqual(["field/Leads:Channel-id"]);
    expect(withNeeds(changes, ["custom_button/b"])).toEqual(
      new Set(["custom_button/b", "workflow_rule/r", "field/Leads:Channel-id"]),
    );
  });

  it("refuses to delete what production still uses, without naming a private item", () => {
    const used = query("used", "1");
    const user = item("report", "Report", { from: "used" });
    const mine = item("report", "Mine", { from: "used" }, { personal: true });
    const [change] = run([used, user], [user], [used, user, mine]);
    expect(change?.obstacles).toEqual([{ reason: "inUse", items: ["Report", ""] }]);
  });

  it("knows a lookup that a letter names together with its module", () => {
    const letter = item("inventory_template", "t", { text: "Leads__Partner.Name" });
    const obstacle = (name: string) =>
      run([field(name), letter], [letter], [field(name), letter])[0]?.obstacles;
    expect(obstacle("Partner")).toEqual([{ reason: "inUse", items: ["t"] }]);
    expect(obstacle("Part")).toEqual([]);
  });

  it("refuses files, records of the sandbox and the deletion of a module", () => {
    const record = (1_000_000_000_000n * 100_001n + SANDBOX_ID_OFFSET + 5n).toString();
    expect(run([], [query("a", record)], [])[0]?.obstacles).toEqual([
      { reason: "record", items: [] },
    ]);
    expect(run([], [{ ...query("a", ""), refused: "files" }], [])[0]?.obstacles).toEqual([
      { reason: "files", items: [] },
    ]);
    const made: Item = {
      kind: "module",
      key: "CustomModule1",
      module: "CustomModule1",
      name: "Projects",
      value: { hidden: false },
    };
    expect(run([made], [], [made])[0]?.obstacles).toEqual([{ reason: "removedModule", items: [] }]);
  });

  it("does not take digits inside the mark of a secret for a record of the sandbox", () => {
    const id = (1_000_000_000_000n * 100_001n + SANDBOX_ID_OFFSET + 5n).toString();
    const mark = `hidden-value-abc${id}${"d".repeat(11)}`;
    const obstacles = (text: string) => run([], [query("a", text)], [])[0]?.obstacles;
    expect(obstacles(`https://hooks.example.com/${mark}`)).toEqual([]);
    expect(obstacles(`${mark}?id=${id}`)).toEqual([{ reason: "record", items: [] }]);
  });

  it("refuses a document template whose images only production has", () => {
    const [before, after] = [item("inventory_template", "t", {}), { name: "New" }];
    const change = item("inventory_template", "t", after);
    expect(run([before], [change], [{ ...before, refused: "files" }])[0]?.obstacles).toEqual([
      { reason: "files", items: [] },
    ]);
  });

  it("deletes a global set although its field goes on with the values by itself", () => {
    const set = (offers: string[][]): Item => ({
      ...{ kind: "global_set", key: "Region", module: null, name: "Region", offers },
      value: { entry: { id: "Region" } },
    });
    const old = set([["Leads", "Area", "North"]]);
    const field = (value: Item["value"], offers?: string[][]): Item => ({
      ...{ kind: "field", key: "Leads:area", module: "Leads", name: "Area", value },
      ...(offers ? { offers } : {}),
    });
    const on = field({ field: { apiName: "Area", globalSet: "Region" }, patch: null }, [
      ["Leads", "Area", "North"],
    ]);
    const off = field({
      field: { apiName: "Area", picklist: [{ storedValue: "North" }] },
      patch: null,
    });
    const asks = item("report", "Asks", { module: "Leads", field: "Area", value: "North" });
    const changes = run([old, on, asks], [off, asks], [old, on, asks]);
    expect(changes.map(({ kind, obstacles }) => [kind, obstacles])).toEqual([
      ["global_set", []],
      ["field", []],
    ]);
    expect(changes[0]?.needs).toEqual(["field/Leads:area"]);
  });

  it("leaves out pages the sandbox was made without, and what is somebody's own", () => {
    const [a, own] = [query("a", "1"), item("report", "Mine", {}, { personal: true })];
    expect(run([], [own], [a], ["profiles"])).toEqual([]);
  });

  it("says when a secret or a hidden value stays behind", () => {
    const hook = item("automation_action", "h", {
      config: { kind: "webhook", url: "https://a.example/secret" },
    });
    const copied = { ...hook, value: marked(hook.value, SALT) };
    // The copy has only the mark; production gave the secret away by deleting the item.
    expect(run([], [copied], [])).toMatchObject([{ incomplete: true }]);
    const renamed = { ...copied, value: { row: { ...(copied.value.row as object), name: "new" } } };
    expect(run([copied], [renamed as Item], [hook])).toMatchObject([{ incomplete: false }]);
    // An address typed in the sandbox itself goes along as it is.
    expect(run([], [hook], [])).toMatchObject([{ incomplete: false }]);
    const variable = (shown: boolean) =>
      item("variable", "v", { value: "abc", in_templates: shown });
    expect(run([], [variable(false)], [])).toMatchObject([{ incomplete: true }]);
    expect(run([], [variable(true)], [])).toMatchObject([{ incomplete: false }]);
  });
});

describe("something that became private in production", () => {
  it("is neither named nor touched, whatever the sandbox did with its copy", () => {
    const shared = query("a", "old");
    const own: Item = { ...query("a", "mine"), name: "Dismissals", personal: true };
    expect(run([shared], [], [own])).toEqual([]);
    expect(run([shared], [query("a", "new")], [own])).toEqual([]);
  });
});

it("deploys a form detachment with its template association change and uses Home customization rights", () => {
  const template = item("canvas_design", "template", { kind: "templates" });
  const linked = item("canvas_design", "form", { kind: "form", template_id: "template" });
  const home = item("canvas_design", "home", { kind: "home" });
  const previous = {
    ...template,
    value: { ...template.value, children: { canvas_template_views: [{ id: "form" }] } },
  };
  const independent = item("canvas_design", "form", { kind: "form", template_id: null });
  const changes = run(
    [previous, linked],
    [template, independent, home],
    [previous, linked],
    ["canvas"],
  );
  expect(withNeeds(changes, ["canvas_design/form"])).toEqual(
    new Set(["canvas_design/form", "canvas_design/template"]),
  );
  expect(withNeeds(changes, ["canvas_design/template"])).toEqual(
    new Set(["canvas_design/template", "canvas_design/form"]),
  );
  expect(changes.find(({ id }) => id === "canvas_design/home")?.right).toBe("customizeHome");
});
