"use client";

import dynamic from "next/dynamic";
import { Alert } from "@/components/ui/alert";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePrivacy } from "./use-privacy";

// Most organizations never switch the area on, so its forms load only where they are shown.
const PrivacySection = dynamic(() =>
  import("./privacy-section").then((module) => module.PrivacySection),
);

interface Place {
  orgSlug: string;
  module: string;
  recordId: string;
}

/** Says above the fields why they cannot be changed; nothing on any other record. */
export function PrivacyNotice({ orgSlug, module, recordId }: Place) {
  const t = useUiTranslations();
  const { privacy } = usePrivacy(orgSlug, module, recordId);
  if (!privacy) return null;
  const { stopped, restricted } = privacy;
  if (!stopped && !restricted.edit && !restricted.email) return null;
  return (
    <div className="mb-3">
      <Alert
        variant="warning"
        title={t(stopped ? "compliance.record.stoppedTitle" : "compliance.record.restrictedTitle")}
      >
        {t(
          stopped
            ? "compliance.record.stoppedText"
            : restricted.edit && restricted.email
              ? "compliance.record.restrictedBoth"
              : restricted.edit
                ? "compliance.record.restrictedEdit"
                : "compliance.record.restrictedEmail",
        )}
      </Alert>
    </div>
  );
}

/** The data privacy section of a record; nothing while the area is off for its module. */
export function RecordPrivacySection({
  editHref,
  listHref,
  users,
  ...place
}: Place & {
  editHref: string;
  listHref: string;
  users: Readonly<Record<string, string>>;
}) {
  const { privacy, refresh } = usePrivacy(place.orgSlug, place.module, place.recordId);
  return privacy ? (
    <PrivacySection
      {...place}
      privacy={privacy}
      editHref={editHref}
      listHref={listHref}
      users={users}
      onChanged={() => void refresh()}
    />
  ) : null;
}
