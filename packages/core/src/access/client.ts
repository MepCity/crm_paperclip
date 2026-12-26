import { closesModule, closesRight } from "../apps/model";
import { catalogueNameOf } from "./catalogue";
import { can, isClosedTeamModule } from "./evaluate";
import type { AccessSnapshot, ClientModulePermissions, ClientPermissions } from "./types";

const list = (value: readonly string[] | undefined, module: string) =>
  (value ?? []).includes(module);

/**
 * Browser payload of one snapshot (ADR 0017 §8). No record data, no other users.
 * Administrators get every flag true for every module they are asked about. A closed team module
 * is not listed, so the page does not even name it. Nor is a module of an app that is not
 * installed; pages find its name in `closedApps` (ADR 0059).
 */
export function toClientPermissions(
  snapshot: AccessSnapshot,
  moduleNames: readonly string[],
): ClientPermissions {
  const p = snapshot.permissions;
  const admin = snapshot.profileKind === "administrator";
  const right = (key: "manageIncentives" | "managePartners" | "manageAbm") =>
    !closesRight(snapshot.closedApps, key) && (admin || p.admin[key]);
  const modules: Record<string, ClientModulePermissions> = {};
  for (const name of new Set(moduleNames.map(catalogueNameOf))) {
    if (closesModule(snapshot.closedApps, name)) continue;
    if (!admin && isClosedTeamModule(snapshot, name)) continue;
    const view = can(snapshot, name, "view");
    const tool = (toolList: readonly string[]) => admin || (view && list(toolList, name));
    modules[name] = {
      view,
      create: can(snapshot, name, "create"),
      edit: can(snapshot, name, "edit"),
      delete: can(snapshot, name, "delete"),
      import: admin || (view && list(p.importModules, name)),
      export: admin || (view && list(p.exportModules, name)),
      massUpdate: tool(p.tools.massUpdate),
      massDelete: tool(p.tools.massDelete),
      changeOwner: tool(p.tools.changeOwner),
      convert: tool(p.tools.convert),
      merge: tool(p.tools.findAndMerge),
      print: tool(p.tools.printView),
      enrollCadence: tool(p.tools.enrollInCadence),
      sendEmail: tool(p.email.send),
      massEmail: tool(p.email.mass),
      lock: tool(p.tools.lock),
      share: tool(p.tools.share),
    };
  }
  // Screens ask under their own name and under the catalogue's; both get the same answer.
  for (const name of moduleNames) {
    const flags = modules[catalogueNameOf(name)];
    if (flags) modules[name] = flags;
  }
  return {
    profile: {
      id: snapshot.profileId,
      name: snapshot.profileName ?? snapshot.profileKind,
      kind: snapshot.profileKind,
    },
    modules,
    closedApps: [...(snapshot.closedApps ?? [])],
    features: p.features,
    tools: {
      manageViews: admin || p.tools.manageViews,
      tags: admin || p.tools.tags,
      recordTimeline: admin || p.tools.recordTimeline,
      manageDealTeam: admin || p.tools.manageDealTeam,
    },
    admin: {
      userManagement: admin || p.admin.userManagement,
      moduleCustomization: admin || p.admin.moduleCustomization,
      manageCurrencies: admin || p.admin.manageCurrencies,
      customizeHome: admin || p.admin.customizeHome,
      manageAutomation: admin || p.admin.manageAutomation,
      manageTemplates: admin || p.admin.manageTemplates,
      emailSettings: admin || p.admin.emailSettings,
      dataManagement: admin || p.admin.dataManagement,
      manageWebforms: admin || p.admin.manageWebforms,
      manageCalendarBooking: admin || p.admin.manageCalendarBooking,
      manageJourneys: admin || p.admin.manageJourneys,
      manageIntegrations: admin || p.admin.manageIntegrations,
      managePortals: admin || p.admin.managePortals,
      manageCompliance: admin || p.admin.manageCompliance,
      manageMotivator: admin || p.admin.manageMotivator,
      manageMcpServers: admin || p.admin.manageMcpServers,
      manageIncentives: right("manageIncentives"),
      manageTeamspace: admin || p.admin.manageTeamspace,
      createTeamModule: admin || p.admin.createTeamModule,
      manageSandbox: admin || p.admin.manageSandbox,
      managePartners: right("managePartners"),
      manageAbm: right("manageAbm"),
    },
    onlyListSubordinates: !admin && p.tools.onlyListSubordinates,
    teamModules: Object.fromEntries(
      [...(snapshot.teamModules ?? [])].flatMap(([name, { profile, teamspaceId, actions }]) =>
        profile
          ? [
              [
                name,
                {
                  profile,
                  teamspaceId,
                  asks: !admin && profile === "requester" && actions.has("create"),
                  closedLists: (["notes", "attachments"] as const).filter(
                    (list) => !actions.has(`${list}View`),
                  ),
                },
              ],
            ]
          : [],
      ),
    ),
  };
}
