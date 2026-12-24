import type { InMemorySchemaCoordinator } from "../customization/coordinator";
import { NotFoundError } from "../errors";
import { createFixtureRecordService } from "../records/fixture";
import { linkedId, PARTNER_COMPANIES, PARTNER_CONTACTS, PARTNER_FIELD } from "../records/partners";
import type { PortalContactModule } from "../records/portal-select";
import { systemOrgContext } from "../tenancy";

export type { PortalContactModule };

export interface PortalContact {
  id: string;
  email: string | null;
  name: string;
  /** The company of a partner contact. */
  companyId?: string;
}

/**
 * Reads the record behind a login: a Contact, or a partner contact with its company. Null when it,
 * or that company, does not exist or is in the recycle bin.
 */
export type PortalContactReader = (
  orgId: string,
  contactId: string,
  module?: PortalContactModule,
) => Promise<PortalContact | null>;

/**
 * The reader must open the organisation's record store with the same schema coordinator as
 * member services: a store first opened without it refuses a later schema-bound service.
 */
export function createFixtureContactReader(
  schema?: InMemorySchemaCoordinator,
): PortalContactReader {
  return (orgId, contactId, module = "Contacts") => readContact(orgId, contactId, module, schema);
}

export const fixtureContactReader: PortalContactReader = createFixtureContactReader();

async function readContact(
  orgId: string,
  contactId: string,
  module: PortalContactModule,
  schema: InMemorySchemaCoordinator | undefined,
): Promise<PortalContact | null> {
  try {
    // System read (ADR 0017 §4.8) used only to prove the identity's own linked Contact.
    const service = createFixtureRecordService(systemOrgContext(orgId), {
      system: true,
      ...(schema ? { schema } : {}),
    });
    const record = await service.get(module, contactId);
    const companyId =
      module === PARTNER_CONTACTS
        ? linkedId(record.fields[PARTNER_FIELD], PARTNER_COMPANIES)
        : undefined;
    if (companyId === null) return null;
    if (companyId) await service.get(PARTNER_COMPANIES, companyId);
    const email = typeof record.fields.Email === "string" ? record.fields.Email.trim() : "";
    const full = record.fields.Full_Name;
    const name =
      typeof full === "string" && full.trim()
        ? full.trim()
        : [record.fields.First_Name, record.fields.Last_Name]
            .filter((v): v is string => typeof v === "string" && v.trim() !== "")
            .join(" ");
    return { id: record.id, email: email || null, name, ...(companyId ? { companyId } : {}) };
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}
