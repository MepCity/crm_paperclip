import { createDb } from "@crm/db";
import {
  createPostgresCalendarPreferenceRepository,
  createPostgresInvitationStores,
} from "@crm/db/calendar";
import { createPostgresDashboardRepository } from "@crm/db/dashboards";
import { createPostgresDefinitionRepository } from "@crm/db/definitions";
import { createTenantDatabase } from "@crm/db/tenancy";
import { createInvitationProcessor } from "../calendar/invitation-store";
import type { CustomizationPort } from "../customization/types";
import { createDashboardPort, type DashboardDependencies } from "../dashboards/service";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { createDefinitionPorts } from "./service";
import type { DefinitionDependencies } from "./types";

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
  customization: Pick<CustomizationPort, "readEffective"> = fixtureCustomizationPort(),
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

/** Per-user calendar preferences, stored in PostgreSQL. */
export async function getCalendarPreferenceRepository() {
  return createPostgresCalendarPreferenceRepository(await tenantDatabase());
}

/** Invitation processing whose state survives a restart: RSVPs, requests and processed mail. */
export async function getPersistentInvitationProcessor() {
  return createInvitationProcessor(createPostgresInvitationStores(await tenantDatabase()));
}
