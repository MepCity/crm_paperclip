"use client";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useAdminPermission } from "@/lib/access";
import { orgBasePath } from "@/lib/crm-paths";
import { fetchLinkAddress, fetchLinks } from "./api";
import { useOpener } from "./use-opener";

const line = "flex min-h-(--size-menu-item-height) items-center text-md font-normal text-primary";

/** The links of the module that the reader may use, for the record on the page. */
export function RecordLinks({
  orgSlug,
  module,
  recordId,
  place,
  offerAdd = false,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  /** Beside the related lists, or as a card of its own on pages without that list. */
  place: "rail" | "card";
  /** Leads people who set up modules to the page where links are made. */
  offerAdd?: boolean;
}) {
  const t = useUiTranslations();
  const open = useOpener();
  const mayAdd = useAdminPermission("moduleCustomization") && offerAdd;
  // Without an answer the record page works as before, only without its links.
  const { data: links = [] } = useQuery({
    queryKey: ["custom-links", orgSlug, module],
    queryFn: () => fetchLinks(orgSlug, module),
    retry: false,
  });
  if (!links.length && !mayAdd) return null;
  const inset = place === "rail" ? "px-(--size-record-rail-text-inset)" : "";
  return (
    <section
      aria-label={t("customActions.links.title")}
      className={place === "card" ? "detail-card border border-panel-border py-2" : undefined}
    >
      <h3
        className={
          place === "card"
            ? "text-md font-bold text-text-strong"
            : `${inset} pt-2 text-sm font-semibold text-text-muted`
        }
      >
        {t("customActions.links.title")}
      </h3>
      {links.length ? (
        <ul>
          {links.map((link) => (
            <li key={link.id}>
              <button
                type="button"
                title={link.description || undefined}
                className={`${line} ${inset} w-full text-start break-words hover:underline`}
                onClick={() =>
                  void open(link.opensTab, () =>
                    fetchLinkAddress(orgSlug, module, link.id, recordId),
                  )
                }
              >
                <span className="min-w-0 break-words">{link.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {mayAdd ? (
        <Link
          href={`${orgBasePath(orgSlug)}/settings/modules/${encodeURIComponent(module)}/custom-link`}
          variant="body"
          className={`${line} ${inset} text-primary! hover:underline`}
        >
          {t("customActions.links.add")}
        </Link>
      ) : null}
    </section>
  );
}
