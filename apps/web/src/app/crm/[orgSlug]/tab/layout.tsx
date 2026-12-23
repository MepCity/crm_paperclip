import type { ReactNode } from "react";
import { MandatoryFieldsGate } from "@/components/records/form/mandatory-fields-gate";
import { ApiProvider } from "@/lib/api/client/provider";

export default async function CrmTabLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  return (
    <ApiProvider key={orgSlug} orgSlug={orgSlug}>
      <MandatoryFieldsGate>{children}</MandatoryFieldsGate>
    </ApiProvider>
  );
}
