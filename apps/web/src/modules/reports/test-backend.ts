import {
  administratorPermissions,
  buildAccessSnapshot,
  standardPermissions,
} from "@crm/core/access";
import { createDefinitionPorts } from "@crm/core/definitions";
import { createMemoryDefinitionRepository } from "@crm/core/definitions/memory";
import type { OrgContext } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";

/**
 * Storage and sign-in for report tests. The screens, server actions, permission checks,
 * definition service and record engine above them are the application's own.
 */
export function createReportBackend() {
  const orgId = crypto.randomUUID();
  const members = [
    { userId: "admin", name: "Ada Admin", role: "admin" as const },
    { userId: "member", name: "Mia Member", role: "member" as const },
  ];
  let current = members[0] as (typeof members)[number];
  /** Report permissions of the member's profile. */
  const feature = { view: true, manage: true, schedule: true, export: true };
  /** Dashboard permissions of the member's profile. */
  const analytics = { view: true, manage: true, export: true };
  const hiddenModules = new Set<string>();
  /** `Module.Field` names the member's profile hides. */
  const hiddenFields = new Set<string>();
  /** Modules whose records the member only sees when they own them. */
  const privateModules = new Set<string>();
  const context = (): OrgContext => ({
    orgId,
    orgSlug: "org",
    orgName: "Org",
    userId: current.userId,
    role: current.role as OrgContext["role"],
  });
  const customization = fixtureCustomizationPort();
  const ports = createDefinitionPorts({
    repository: createMemoryDefinitionRepository(),
    customization,
    canManageReports: async () => feature.manage,
  });
  const snapshot = async () => {
    const permissions = standardPermissions();
    permissions.features.reports = { ...feature };
    permissions.features.analytics = { ...analytics };
    for (const module of hiddenModules)
      Object.assign(permissions.modules, {
        [module]: { view: false, create: false, edit: false, delete: false },
      });
    const admin = current.role === "admin";
    return buildAccessSnapshot({
      orgId,
      userId: current.userId,
      version: 1,
      profile: {
        id: "p",
        kind: admin ? "administrator" : "standard",
        permissions: admin ? administratorPermissions() : permissions,
      },
      fieldRows: admin
        ? []
        : [...hiddenFields].map((name) => {
            const [module = "", field = ""] = name.split(".");
            return { module, field, access: "hidden" as const };
          }),
      roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: members.map(({ userId }) => ({ userId, roleId: "r", profileId: "p" })),
      groupMembers: [],
      defaults: [...privateModules].map((module) => ({ module, level: "private" as const })),
      rules: [],
    });
  };
  return {
    context,
    ports,
    customization,
    snapshot,
    members,
    feature,
    analytics,
    hiddenModules,
    hiddenFields,
    privateModules,
    records: () =>
      createFixtureRecordService(context(), {
        access: snapshot,
        listMemberIds: async () => members.map((member) => member.userId),
      }),
    signInAs(userId: "admin" | "member") {
      current = members.find((member) => member.userId === userId) as (typeof members)[number];
    },
  };
}
export type ReportBackend = ReturnType<typeof createReportBackend>;
