import { describe, expect, it } from "vitest";
import { assertWidgetPlacements } from "../configuration/embedded-tools";
import { type Item, itemId } from "../configuration/items";
import { pack, SOMEBODY, unpack } from "./package";

const id = (digit: number) => `11111111-1111-4111-8111-${String(digit).padStart(12, "0")}`;
const [ANN, BEN, OWNER] = [id(1), id(2), id(3)];
const item = (kind: string, key: string, row: object, more: Partial<Item> = {}): Item => ({
  kind,
  key,
  module: null,
  name: key,
  value: { row: { id: key, ...row } } as Item["value"],
  ...more,
});
const items = (...list: Item[]) => new Map(list.map((one) => [itemId(one), one]));
const packed = (list: Item[], records: string[] = []) =>
  pack(items(...list), "salt", new Set([ANN, BEN]), new Set(records));
const receiver = (list: Item[], more = {}) => ({
  items: items(...list),
  ownerId: OWNER,
  profiles: new Set<string>(),
  roles: new Set<string>(),
  moduleNumbers: [],
  ...more,
});

describe("a configuration on its way to another organization", () => {
  it("names one person instead of everybody, once in each list", () => {
    const { items: sent } = packed([item("query", id(10), { users: [ANN, BEN], owner: ANN })]);
    expect(sent[0]?.value).toEqual({ row: { id: id(10), users: [SOMEBODY], owner: SOMEBODY } });
    const { put } = unpack(sent, receiver([]));
    expect(put[0]?.value).toEqual({ row: { id: id(10), users: [OWNER], owner: OWNER } });
  });

  it("keeps one share of a template for everybody it was shared with", () => {
    const share = (key: string, user: string, can_edit: boolean) => ({
      ...{ id: key, template_id: id(10), user_id: user, can_edit },
    });
    const shares = [share(id(11), ANN, false), share(id(12), BEN, true)];
    const template = item("inventory_template", id(10), {});
    const value = { ...template.value, children: { inventory_template_shares: shares } };
    const { items: sent } = packed([{ ...template, value: value as Item["value"] }]);
    expect(sent[0]?.value.children).toEqual({
      inventory_template_shares: [share(id(11), SOMEBODY, false)],
    });
  });

  it("leaves behind what names a record, and what names that", () => {
    const record = "123456000000000001";
    const { items: sent, leftOut } = packed(
      [
        item("query", id(10), { of: record }),
        item("report", id(11), { from: id(10) }),
        item("query", id(12), { number: "123456000000000009" }),
        item("report", id(13), {}, { personal: true }),
      ],
      [record],
    );
    expect(sent.map(({ key }) => key)).toEqual([id(12)]);
    expect(leftOut.map(({ name }) => name)).toEqual([id(10), id(11)]);
  });

  it("finds the profiles, roles and defaults every organization has", () => {
    const profile = (key: string, kind: string, name: string) =>
      item("profile", key, { kind, name });
    const role = (key: string, name: string, parent: string | null) =>
      item("role", key, { name, parent_role_id: parent });
    const own = [
      profile(id(20), "administrator", "Administrator"),
      role(id(21), "Chief", null),
      profile(id(22), "custom", "In use"),
      profile(id(23), "custom", "Unused"),
      role(id(24), "Middle", id(21)),
      role(id(25), "Held", id(24)),
      role(id(26), "Free", id(21)),
    ];
    const sent = [
      profile(id(30), "administrator", "Administrator"),
      role(id(31), "CEO", null),
      role(id(32), "Below", id(31)),
      item("custom_link", id(33), { profile_ids: [id(30)] }),
    ];
    const { put, remove } = unpack(
      sent,
      receiver(own, { profiles: new Set([id(22)]), roles: new Set([id(25)]) }),
    );
    expect(put.map(({ key }) => key)).toEqual([id(20), id(21), id(32), id(33)]);
    expect(put[2]?.value.row).toMatchObject({ parent_role_id: id(21) });
    expect(put[3]?.value.row).toMatchObject({ profile_ids: [id(20)] });
    // Members keep what they have, up to the top of the tree.
    expect(remove.map(({ key }) => key)).toEqual([id(23), id(26)]);
  });

  it("gives made modules numbers that were never used", () => {
    const made: Item = {
      kind: "module",
      key: "CustomModule2",
      module: "CustomModule2",
      name: "Projects",
      value: { hidden: false },
    };
    const { put } = unpack(
      [
        made,
        item("query", id(10), {
          from: "CustomModule2",
          not: "CustomModule22",
          link: "CustomModule2__Owner",
        }),
      ],
      receiver([], { moduleNumbers: [2, 5] }),
    );
    expect(put[0]).toMatchObject({ key: "CustomModule6", module: "CustomModule6" });
    expect(put[1]?.value.row).toMatchObject({ from: "CustomModule6", not: "CustomModule22" });
    expect(put[1]?.value.row).toMatchObject({ link: "CustomModule6__Owner" });
  });

  it("deletes somebody's own list only when it needs what goes", () => {
    const gone = item("query", id(10), {});
    const needs = item("report", id(11), { from: id(10) }, { personal: true });
    const free = item("report", id(12), {}, { personal: true });
    expect(unpack([], receiver([gone, needs, free])).remove.map(({ key }) => key)).toEqual([
      id(10),
      id(11),
    ]);
  });

  it("tells folders of several people apart when they become those of one", () => {
    const folder = (key: string) => item("template_folder", key, { name: "Mine" });
    const { put } = unpack([folder(id(10)), folder(id(11))], receiver([]));
    expect(put.map(({ name }) => name)).toEqual(["Mine", "Mine (2)"]);
  });
});

it("keeps the embedded placement IDs through configuration export and organization copy", () => {
  const [widget, query, fn, component] = [id(40), id(41), id(42), id(43)];
  const definition = {
    screens: [
      {
        sections: [
          {
            items: [
              { kind: "widget", widgetId: widget },
              { kind: "query", queryId: query, parameters: {} },
            ],
          },
        ],
        buttons: [{ functionCall: { functionId: fn }, customActions: [{ functionId: fn }] }],
      },
    ],
  };
  const blueprint = { draft: { transitions: [{ during: [{ kind: "widget", widget }] }] } };
  const { items: sent } = packed([
    item("widget", widget, {}),
    item("query", query, {}),
    item("function", fn, {}),
    item("ui_component", component, {}),
    item("wizard", id(44), { definition }),
    item("blueprint", id(45), {}, { value: { entry: blueprint } }),
    item("web_tab", id(46), { component_id: component }),
  ]);
  const { put } = unpack(sent, receiver([]));
  expect(put.find(({ kind }) => kind === "wizard")?.value.row).toMatchObject({ definition });
  expect(put.find(({ kind }) => kind === "blueprint")?.value.entry).toEqual(blueprint);
  expect(put.find(({ kind }) => kind === "web_tab")?.value.row).toMatchObject({
    component_id: component,
  });
});

it("refuses a deployment that changes a widget's kind while production uses it", () => {
  const widget = item("widget", id(50), { type: "blueprint" });
  const blueprint = item(
    "blueprint",
    id(51),
    {},
    {
      value: {
        entry: {
          published: { transitions: [{ during: [{ kind: "widget", widget: widget.key }] }] },
        },
      },
    },
  );
  const current = items(widget, blueprint);
  const changed = item("widget", widget.key, { type: "wizard" });
  expect(() => assertWidgetPlacements(current, [changed], [])).toThrow(blueprint.name);
  expect(() => assertWidgetPlacements(current, [changed], [blueprint])).not.toThrow();
});
