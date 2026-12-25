import { createDb } from "@crm/db";
import {
  createPostgresCalendarPreferenceRepository,
  createPostgresInvitationStores,
} from "@crm/db/calendar";
import { createPostgresDashboardRepository } from "@crm/db/dashboards";
import { createPostgresDefinitionRepository } from "@crm/db/definitions";
import { createTenantDatabase } from "@crm/db/tenancy";
import { createInvitationProcessor } from "../calendar/invitation-store";
import { createDashboardPort, type DashboardDependencies } from "../dashboards/service";
import { DASHBOARD_TRASH_DAYS } from "../dashboards/types";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import { createDefinitionPorts } from "./service";
import type { DefinitionDependencies, DefinitionMetadata } from "./types";

export { openReportFilter, sealReportFilter } from "./report-filter-seal";

type TenantDatabase = Awaited<ReturnType<typeof createTenantDatabase>>;
let shared: Promise<TenantDatabase> | undefined;

/** Dedicated restricted connection; never fall back to the identity/owner pool. */
function tenantDatabase(): Promise<TenantDatabase> {
  shared ??= (async () => {
    const url = process.env.CRM_DATABASE_URL;
    if (!url) throw new Error("CRM persistence is unavailable");
    const db = createDb(url);
    try {
      return await createTenantDatabase(db.$client, []);
    } catch (error) {
      await db.$client.end();
      throw error;
    }
  })().catch((error) => {
    shared = undefined;
    throw error;
  });
  return shared;
}

export async function getPersistentDefinitionPorts(
  customization: DefinitionMetadata = fixtureCustomizationPort(),
  /** Whether the actor's profile allows writing reports; administrators always may. */
  canManageReports: DefinitionDependencies["canManageReports"] = async () => false,
) {
  return createDefinitionPorts({
    repository: createPostgresDefinitionRepository(await tenantDatabase()),
    customization,
    canManageReports,
  });
}

export async function getPersistentDashboardPort(
  dependencies: Omit<DashboardDependencies, "repository">,
) {
  return createDashboardPort({
    ...dependencies,
    repository: createPostgresDashboardRepository(await tenantDatabase()),
  });
}

/** Ends the days of deleted dashboards and components, whether or not somebody opens the trash. */
export async function cleanDashboardTrash(ctx: OrgContext): Promise<void> {
  const repository = createPostgresDashboardRepository(await tenantDatabase());
  await repository.clean(ctx, DASHBOARD_TRASH_DAYS);
}

/** Per-user calendar preferences, stored in PostgreSQL. */
export async function getCalendarPreferenceRepository() {
  return createPostgresCalendarPreferenceRepository(await tenantDatabase());
}

/** Invitation processing whose state survives a restart: RSVPs, requests and processed mail. */
export async function getPersistentInvitationProcessor() {
  return createInvitationProcessor(createPostgresInvitationStores(await tenantDatabase()));
}
