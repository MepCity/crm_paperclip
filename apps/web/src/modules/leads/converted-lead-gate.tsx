"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { useRecord } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { ConvertedLeadNotice } from "./converted-lead-notice";

/**
 * A converted lead has no page of its own any more: opening it leads to its contact. Without a
 * reachable contact the visitor sees where the lead went instead.
 */
export function ConvertedLeadGate({
  orgSlug,
  leadId,
  stay = false,
  children,
}: {
  orgSlug: string;
  leadId: string;
  /** Names the contact instead of opening it, where the lead is only a part of the page. */
  stay?: boolean;
  children: ReactNode;
}) {
  const lead = useRecord("Leads", leadId);
  const converted = lead.data?.fields.Converted__s === true ? lead.data : undefined;
  if (!converted) return children;
  const target = converted.fields.Converted_Contact;
  const contactId =
    target && typeof target === "object" && "id" in target ? String(target.id) : null;
  const notice = <ConvertedLeadNotice orgSlug={orgSlug} lead={converted} />;
  return contactId && !stay ? (
    <ToContact orgSlug={orgSlug} contactId={contactId} fallback={notice} />
  ) : (
    notice
  );
}

function ToContact({
  orgSlug,
  contactId,
  fallback,
}: {
  orgSlug: string;
  contactId: string;
  fallback: ReactNode;
}) {
  const router = useRouter();
  const contact = useRecord("Contacts", contactId);
  const found = Boolean(contact.data);
  useEffect(() => {
    if (found) router.replace(moduleRecordPath(orgSlug, "Contacts", contactId));
  }, [found, router, orgSlug, contactId]);
  return contact.isError ? fallback : null;
}
