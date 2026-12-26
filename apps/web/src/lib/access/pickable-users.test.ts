import type { OrgContext } from "@crm/core";
import { recordGate } from "@crm/core/functions";
import { beforeEach, expect, it, vi } from "vitest";
import { functionUsers } from "./pickable-users";

const directory = vi.hoisted(() => ({
  access: vi.fn(),
  members: vi.fn(),
  former: vi.fn(),
}));
vi.mock("@crm/core", () => ({
  listMembers: directory.members,
  listFormerMembers: directory.former,
}));
vi.mock("@crm/core/access", () => ({ getAccessSnapshot: directory.access }));

const ctx: OrgContext = {
  orgId: "function-org",
  orgSlug: "function-org",
  orgName: "Function Org",
  userId: "self",
  role: "member",
};
const member = (id: string) => ({ userId: id, name: `User ${id}`, email: `${id}@example.test` });
const user = (id: string, active = true) => ({
  id,
  name: member(id).name,
  email: member(id).email,
  active,
});
const ask = (person: OrgContext | null) =>
  recordGate({
    person: async () => person,
    records: () => {
      throw new Error("No record service is needed for the directory.");
    },
    tools: { users: functionUsers },
    functions: { resolve: async () => null, remember: () => {} },
    describeError: async (_ctx, { message }) => ({ message }),
  }).call('["users"]');

beforeEach(() => {
  vi.clearAllMocks();
  directory.members.mockResolvedValue(["self", "report", "peer"].map(member));
  directory.former.mockResolvedValue([member("former")]);
  directory.access.mockResolvedValue({
    profileKind: "standard",
    userId: ctx.userId,
    permissions: { tools: { onlyListSubordinates: true } },
    subordinateUserIds: new Set(["report"]),
  });
});

it("only hands out the directory rows and emails a restricted actor can pick", async () => {
  expect(JSON.parse(await ask(ctx))).toEqual({ value: [user("self"), user("report")] });
  expect(directory.members).toHaveBeenCalledWith(ctx);
  expect(directory.former).not.toHaveBeenCalled();
});

it("returns inactive entries in an unrestricted directory and none after membership is lost", async () => {
  directory.access.mockResolvedValue({ profileKind: "administrator" });
  expect(JSON.parse(await ask(ctx))).toEqual({
    value: [user("self"), user("report"), user("peer"), user("former", false)],
  });
  expect(directory.former).toHaveBeenCalledWith(ctx);
  await expect(ask(null)).rejects.toMatchObject({ reason: "no_access" });
  expect(directory.members).toHaveBeenCalledTimes(1);
});
