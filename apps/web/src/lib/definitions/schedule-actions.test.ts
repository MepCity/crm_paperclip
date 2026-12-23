import { buildAccessSnapshot, standardPermissions } from "@crm/core/access";
import { beforeEach, expect, it, vi } from "vitest";
import { getReportSchedule, removeReportSchedule, saveReportSchedule } from "./schedule-actions";

const { snapshot, items, store } = vi.hoisted(() => ({
  snapshot: vi.fn(),
  items: vi.fn(),
  store: { get: vi.fn(), save: vi.fn(), remove: vi.fn() },
}));
vi.mock("@/lib/session", () => ({
  requireOrgContext: async () => ({ orgId: "tenant", userId: "me", role: "member" }),
}));
vi.mock("@crm/core/access", async (original) => ({
  ...(await original<object>()),
  getAccessSnapshot: snapshot,
}));
vi.mock("./reports", () => ({ listReportItems: items }));
vi.mock("@/server/reports/schedules", () => ({ reportSchedules: store }));

const input = {
  frequency: "daily",
  time: "09:00",
  recipients: ["a@example.test"],
  active: true,
} as const;
const all = () => [
  getReportSchedule("org", "r1"),
  saveReportSchedule("org", "r1", input),
  removeReportSchedule("org", "r1"),
];
function profile(reports: Partial<Record<"manage" | "schedule", boolean>>) {
  const permissions = structuredClone(standardPermissions());
  Object.assign(permissions.features.reports, reports);
  snapshot.mockResolvedValue(
    buildAccessSnapshot({
      orgId: "tenant",
      userId: "me",
      version: 1,
      profile: { id: "p", kind: "standard", permissions },
      fieldRows: [],
      roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "me", roleId: "r", profileId: "p" }],
      groupMembers: [],
      defaults: [],
      rules: [],
    }),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  items.mockResolvedValue([{ id: "r1", deleted: false, systemFolder: null, canManage: true }]);
});

it("needs the profile's right to schedule reports as well as to manage them", async () => {
  for (const refused of [{ schedule: false }, { manage: false }]) {
    profile(refused);
    for (const result of all())
      expect(await result).toEqual({ ok: false, error: { code: "forbidden" } });
  }
  for (const method of Object.values(store)) expect(method).not.toHaveBeenCalled();
  profile({});
  for (const result of all()) expect((await result).ok).toBe(true);
});
