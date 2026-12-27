"use client";

import { foldCase } from "@crm/core/text";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import { type ClientPermissions, usePermissions } from "@/lib/access";
import { isShutModule, moduleAllows } from "@/lib/access/module-allows";
import { moduleCreatePath, moduleTabPath } from "@/lib/crm-paths";
import { useMadeModules } from "@/lib/made-modules-context";
import { appNav, type CreateRecordEntry, createRecordsNav, workspaceAt } from "./nav";
import { renderShellPanel, usePanelOpening, usePanelReturnFocus } from "./panel-opening";
import "@/components/parts.css";

/** Interim: case-insensitive substring on the label. No search term was observed in the reference. */
function matchesEntry(entry: CreateRecordEntry, query: string): boolean {
  const needle = foldCase(query.trim());
  return needle === "" || foldCase(entry.label).includes(needle);
}

/** The reference offers projects among the things people work on together. */
const COLLABORATION = ["Projects"];
const PARTNER_MODULES = new Set(appNav.prm.links.flatMap(({ module }) => module ?? []));

/** Without permissions at hand nothing is offered that a page would then refuse. */
const useCanCreateModules = () => {
  const admin: ClientPermissions["admin"] | undefined = usePermissions()?.admin;
  return {
    organization: admin?.moduleCustomization ?? false,
    team: admin?.createTeamModule ?? false,
  };
};

export function CreateRecordsMenu({
  orgSlug,
  entries = createRecordsNav,
}: {
  orgSlug: string;
  entries?: readonly CreateRecordEntry[];
}) {
  const t = useUiTranslations();
  const label = useShellLabel();
  const permissions = usePermissions();
  const made = useMadeModules()
    .filter(({ apiName, hidden }) => !hidden && moduleAllows(permissions, apiName, "create"))
    .map(({ apiName, singular }) => ({
      id: apiName,
      label: singular,
      path: (slug: string) => moduleCreatePath(slug, apiName),
    }));
  const inPartnerApp = workspaceAt(orgSlug, usePathname() ?? "") === "prm";
  const translated = [...entries, ...made]
    .filter(
      ({ id }) =>
        (COLLABORATION.includes(id) || !isShutModule(permissions, id)) &&
        (inPartnerApp || !PARTNER_MODULES.has(id)),
    )
    .map((entry) => ({
      ...entry,
      label: label(entry.id, entry.label),
    }));
  const panelOpening = usePanelOpening();
  const [open, setOpen] = useState(false);
  const trigger = usePanelReturnFocus(open);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLDivElement | null>(null);
  const isAllowed = useCanCreateModules();
  const configurations = [
    ...(isAllowed.organization
      ? [{ id: "organization", label: t("teamModules.newOrganization"), type: "custom" }]
      : []),
    ...(isAllowed.team ? [{ id: "team", label: t("teamModules.new"), type: "team" }] : []),
  ];
  const visible = translated.filter(
    (entry) => !COLLABORATION.includes(entry.id) && matchesEntry(entry, query),
  );
  const collaboration = translated.filter(({ id }) => COLLABORATION.includes(id));
  useEffect(() => {
    if (!open) return;
    // The reference opens with the search box focused. React Aria focuses the dialog itself
    // in the same commit, so the box is focused after that settles.
    const frame = requestAnimationFrame(() => search.current?.querySelector("input")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const row = (id: string, name: string, href: string) => (
    <Link
      key={id}
      variant="body"
      className="create-records-row"
      href={href}
      prefetch={false}
      onPress={() => setOpen(false)}
    >
      <Icons.createRecordPlus className="create-records-row-icon" aria-hidden />
      <span>{name}</span>
    </Link>
  );
  return (
    <PopoverTrigger
      isOpen={open}
      onOpenChange={(next) => {
        // Reopening starts from the unfiltered list, like a freshly opened menu.
        if (next) {
          panelOpening();
          setQuery("");
        }
        setOpen(next);
      }}
    >
      <Button
        ref={trigger}
        variant="icon"
        size="compact"
        aria-label={t("shell.createRecords")}
        data-shortcut="createRecord"
        className="create-records-trigger size-(--size-topbar-quick-create) shrink-0"
      >
        <Icons.plus className="size-(--size-topbar-icon)" aria-hidden />
      </Button>
      <Popover
        render={renderShellPanel}
        title={t("shell.createRecords")}
        placement="bottom end"
        offset={0}
        className="create-records-panel w-(--size-create-menu-width) h-(--size-create-menu-height)"
        contentClassName="create-records-content"
      >
        <div className="create-records-search" ref={search}>
          <TextField
            label={t("common.actions.search")}
            placeholder={t("common.actions.search")}
            variant="filter-search"
            value={query}
            onChange={setQuery}
          />
        </div>
        <div className="create-records-list">
          {visible.map(({ id, label: name, path }) => row(id, name, path(orgSlug)))}
        </div>
        {configurations.length + collaboration.length > 0 && (
          <div className="create-records-configurations">
            {configurations.length > 0 && (
              <section aria-labelledby="create-records-configurations">
                <h3 id="create-records-configurations">{t("teamModules.newConfigurations")}</h3>
                {configurations.map(({ id, label: name, type }) =>
                  row(id, name, `/crm/${orgSlug}/settings/modules/create?moduleType=${type}`),
                )}
              </section>
            )}
            {collaboration.length > 0 && (
              <section aria-labelledby="create-records-collaboration">
                <h3 id="create-records-collaboration">{t("shell.collaborationItems")}</h3>
                {collaboration.map(({ id, path }) =>
                  row(
                    id,
                    t("metadata.modules.Projects.plural"),
                    // The page that introduces them, while they are not installed.
                    isShutModule(permissions, id) ? moduleTabPath(orgSlug, id) : path(orgSlug),
                  ),
                )}
              </section>
            )}
          </div>
        )}
      </Popover>
    </PopoverTrigger>
  );
}
