import type { FieldValue, RecordData } from "@crm/core/records";
import type { ReactNode } from "react";
import { RecordPortrait } from "@/components/records/files/file-list";
import { MailAddress } from "@/components/records/masked-values";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { DeskPhoneLineIcon, EnvelopeLineIcon, HandsetLineIcon } from "./contact-line-icons";

/** The text of a value; null when there is nothing to draw. */
export const textOf = (value: FieldValue | undefined) =>
  typeof value === "string" && value.trim() ? value : null;

/** Portrait, name and ways to reach a person; an empty value draws no line. */
export function ContactLines({
  contact,
  href,
  company,
}: {
  contact: RecordData;
  href: string;
  company?: ReactNode;
}) {
  const { fields } = contact;
  const email = textOf(fields.Email);
  const phone = textOf(fields.Phone);
  const mobile = textOf(fields.Mobile);
  return (
    <>
      <div data-contact-portrait aria-hidden className="detail-contact-portrait">
        <RecordPortrait
          module="Contacts"
          recordId={contact.id}
          value={fields.Record_Image}
          fallback={<Icons.recordPortrait className="size-full" />}
        />
      </div>
      <div className="min-w-0">
        <Link href={href} variant="body" className="detail-contact-name">
          {textOf(fields.Full_Name) ?? contact.id}
        </Link>
        {company ? <ContactLine>{company}</ContactLine> : null}
        {email ? (
          <ContactLine icon={<EnvelopeLineIcon />}>
            <MailAddress address={email} />
          </ContactLine>
        ) : null}
        {phone ? (
          <ContactLine icon={<DeskPhoneLineIcon />}>
            <span dir="ltr">{phone}</span>
          </ContactLine>
        ) : null}
        {mobile ? (
          <ContactLine icon={<HandsetLineIcon />}>
            <span dir="ltr">{mobile}</span>
          </ContactLine>
        ) : null}
      </div>
    </>
  );
}

export function ContactLine({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="detail-contact-line">
      {icon}
      <span className="min-w-0">{children}</span>
    </div>
  );
}
