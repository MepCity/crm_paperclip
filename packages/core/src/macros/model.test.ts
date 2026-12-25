import { expect, it } from "vitest";
import { hasMacros, MACRO_LIMITS, type MacroAction, macroInputSchema } from "./model";

const update = (field: string): MacroAction => ({ kind: "field_update", field, value: "x" });
const task: MacroAction = {
  kind: "create_task",
  subject: "Call",
  dueInDays: null,
  priority: null,
  status: null,
  ownerId: null,
  description: "",
};
const email: MacroAction = { kind: "email", templateId: crypto.randomUUID() };
const takes = (actions: MacroAction[], more: object = {}) =>
  macroInputSchema.safeParse({ name: "One", actions, ...more }).success;

it("is there for leads, contacts, deals and made modules only", () => {
  for (const module of ["Leads", "Contacts", "Deals"]) expect(hasMacros(module)).toBe(true);
  for (const module of ["Accounts", "Tasks", "Cases", "Quotes"])
    expect(hasMacros(module)).toBe(false);
});

it("holds one e-mail, three fields and three tasks at most, and never nothing", () => {
  expect(MACRO_LIMITS).toEqual({ email: 1, field_update: 3, create_task: 3 });
  const full = [email, update("A"), update("B"), update("C"), task, task, task];
  expect(takes(full)).toBe(true);
  for (const extra of [email, update("D"), task]) expect(takes([...full, extra])).toBe(false);
  expect(takes([])).toBe(false);
  expect(takes([update("A"), update("A")])).toBe(false);
});

it("needs a name, and people when it is shared with chosen ones", () => {
  expect(macroInputSchema.safeParse({ name: "  ", actions: [task] }).success).toBe(false);
  expect(takes([task], { visibility: "shared", shares: [] })).toBe(false);
  expect(
    takes([task], { visibility: "shared", shares: [{ type: "user", id: crypto.randomUUID() }] }),
  ).toBe(true);
});

it("keeps the optional assignment notification flag on a task", () => {
  const legacy = macroInputSchema.parse({ name: "Follow up", actions: [task] });
  expect(legacy.actions).toEqual([task]);
  for (const notifyAssignee of [true, false]) {
    const action = { ...task, notifyAssignee };
    const saved = macroInputSchema.parse({ name: "Follow up", actions: [action] });
    expect(saved.actions).toEqual([action]);
  }
});
