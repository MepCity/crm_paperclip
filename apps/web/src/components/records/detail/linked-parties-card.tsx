"use client";

import type { FieldValue, ModuleRecordReference, RecordData } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import type { ReactNode } from "react";
import { isMaskText } from "@/components/records/masked-values";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access";
import { useRecord } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { websiteHref } from "../field-format";
import { DeskPhoneLineIcon } from "./contact-line-icons";
import { ContactLine, ContactLines, textOf } from "./contact-lines";

/** The lookup fields whose records the card introduces; a contact names its own company alike. */
export interface LinkedPartiesFields {
  company: string;
  contact: string;
}

/** A lookup the reader may know about; a restricted one looks like an empty one. */
const linkOf = (value: FieldValue | undefined) => {
  if (!value || typeof value !== "object" || !("module" in value) || !("id" in value)) return null;
  const link = value as ModuleRecordReference;
  return isRestrictedId(link.id) ? null : link;
};

/** The record behind a lookup; nothing is asked for that the reader may not open. */
function useParty(value: FieldValue | undefined) {
  const link = linkOf(value);
  const readable = useModulePermission(link?.module, "view");
  const open = readable ? link : null;
  const { data, isLoading } = useRecord(open?.module ?? "", open?.id ?? "");
  return { module: open?.module ?? "", record: open ? data : undefined, isLoading };
}

/** The company and the contact of a document, side by side; whichever is missing is left out. */
export function LinkedPartiesCard({
  record,
  fields,
  orgSlug,
}: {
  record: RecordData;
  fields: LinkedPartiesFields;
  orgSlug: string;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const company = useParty(record.fields[fields.company]);
  const contact = useParty(record.fields[fields.contact]);
  const employer = linkOf(contact.record?.fields[fields.company]);
  const employerOpens = useModulePermission(employer?.module, "view");

  if (company.isLoading || contact.isLoading || !(company.record || contact.record)) return null;
  return (
    <section
      aria-label={t("recordUi.detail.partiesSummary")}
      data-linked-parties
      className="detail-card detail-parties-card"
    >
      <div className="detail-parties">
        {company.record ? (
          <div className="detail-party">
            <h3 className="detail-party-title">{display.getModulePlural(company.module)}</h3>
            <CompanyLines
              company={company.record}
              href={moduleRecordPath(orgSlug, company.module, company.record.id)}
            />
          </div>
        ) : null}
        {contact.record ? (
          <div className="detail-party">
            <h3 className="detail-party-title">{display.getModulePlural(contact.module)}</h3>
            <div className="detail-contact">
              <ContactLines
                contact={contact.record}
                href={moduleRecordPath(orgSlug, contact.module, contact.record.id)}
                company={
                  employer && employerOpens ? (
                    <Link
                      href={moduleRecordPath(orgSlug, employer.module, employer.id)}
                      variant="body"
                    >
                      {employer.name}
                    </Link>
                  ) : (
                    employer?.name
                  )
                }
              />
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function CompanyLines({ company, href }: { company: RecordData; href: string }) {
  const { fields } = company;
  const website = textOf(fields.Website);
  const address = website && !isMaskText(website) ? websiteHref(website) : null;
  const phone = textOf(fields.Phone);
  let site: ReactNode = website;
  if (address)
    site = (
      <Link href={address} variant="body" prefetch={false}>
        {website}
      </Link>
    );
  return (
    <>
      <Link href={href} variant="body" className="detail-contact-name">
        {textOf(fields.Account_Name) ?? company.id}
      </Link>
      {site ? <ContactLine>{site}</ContactLine> : null}
      {phone ? (
        <ContactLine icon={<DeskPhoneLineIcon />}>
          <span dir="ltr">{phone}</span>
        </ContactLine>
      ) : null}
    </>
  );
}
