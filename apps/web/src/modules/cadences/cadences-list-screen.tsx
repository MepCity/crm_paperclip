"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { messageOr } from "@/lib/api/client/message-or";
import { createCadence, fetchCadences } from "./api";
import type { CadenceAudience, CadenceModule, CadenceSummary } from "./types";

interface CadencesListScreenProps {
  orgSlug: string;
}

function CadenceFilter({
  name,
  options,
  value,
  onChange,
}: {
  name: "module" | "status";
  options: Readonly<Record<string, string>>;
  value: string;
  onChange: (value: string) => void;
}) {
  const label = options[value];
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // The non-modal menu closes on focus leaving it. A click on blank space can leave
  // focus on the body, so also dismiss pointer interactions outside the trigger and menu.
  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      const target = event.target;
      if (
        target instanceof Node &&
        !trigger.current?.contains(target) &&
        !document.getElementById(menuId)?.parentElement?.contains(target)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [menuId, open]);

  return (
    <>
      <Button
        ref={trigger}
        variant="icon"
        size="compact"
        className="gap-1 text-sm! font-semibold text-text-strong!"
        data-testid={`${name}-filter-button`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onPress={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {label}
        <Icons.filterChevronDown
          aria-hidden
          className="h-(--size-settings-filter-caret-height) w-(--size-settings-filter-caret-width)"
        />
      </Button>
      {open && (
        <Menu
          id={menuId}
          anchor={{ ref: trigger, onClose: () => setOpen(false) }}
          isNonModal
          shouldCloseOnInteractOutside={(element) => !trigger.current?.contains(element)}
          placement="bottom start"
          aria-label={label}
          data-testid={`${name}-filter-menu`}
          selectionMode="single"
          selectedKeys={[value]}
          onAction={(key) => {
            setOpen(false);
            onChange(String(key));
          }}
        >
          {Object.entries(options).map(([key, text]) => (
            <MenuItem key={key} id={key} className="data-selected:font-semibold">
              {text}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}

export function CadencesListScreen({ orgSlug }: CadencesListScreenProps) {
  const t = useUiTranslations();
  const router = useRouter();

  const [cadences, setCadences] = useState<CadenceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [moduleFilter, setModuleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Create dialog state (C2)
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [cadenceName, setCadenceName] = useState("");
  const [cadenceModule, setCadenceModule] = useState<CadenceModule | "">("");
  const [cadenceDesc, setCadenceDesc] = useState("");
  const [cadenceAudienceType, setCadenceAudienceType] = useState<"none" | "manual" | "custom_view">(
    "none",
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    void fetchCadences(orgSlug, { search, module: moduleFilter, status: statusFilter })
      .then((list) => {
        if (current) setCadences(list);
      })
      .catch((reason: unknown) => {
        if (current) setError(messageOr(reason, t("loadErrors.cadences.loadList")));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [orgSlug, search, moduleFilter, statusFilter, t]);

  const handleOpenCreateDialog = () => {
    setCadenceName("");
    setCadenceModule("");
    setCadenceDesc("");
    setCadenceAudienceType("none");
    setCreateError(null);
    setCreateDialogOpen(true);
  };

  const isNextValid =
    cadenceName.trim().length > 0 && cadenceModule !== "" && cadenceAudienceType !== "none";

  const handleCreate = async () => {
    if (!isNextValid) return;
    try {
      setCreating(true);
      setCreateError(null);
      const audience: CadenceAudience =
        cadenceAudienceType === "custom_view"
          ? { kind: "custom_view", viewId: "all-records", enrollNewMatches: true }
          : { kind: "manual" };

      const created = await createCadence(orgSlug, {
        name: cadenceName.trim(),
        module: cadenceModule as CadenceModule,
        description: cadenceDesc.trim(),
        audience,
      });
      setCreateDialogOpen(false);
      router.push(`/crm/${orgSlug}/settings/cadences/${created.id}`);
    } catch (err) {
      setCreateError(messageOr(err, t("loadErrors.cadences.create")));
      setCreating(false);
    }
  };

  const moduleNameMap: Record<CadenceModule, string> = {
    Leads: t("shell.leads"),
    Contacts: t("shell.contacts"),
    Accounts: t("shell.accounts"),
    Deals: t("shell.deals"),
  };

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-xl font-semibold text-text-strong">
          {t("modules.cadences.list.title")}
        </h1>
        <p className="mt-1 text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
          {t("modules.cadences.list.description")}
        </p>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsListSearch
          label={t("modules.cadences.list.searchPlaceholder")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          data-testid="cadence-search-input"
        />
        <Button
          size="settings"
          onPress={handleOpenCreateDialog}
          className="ms-auto"
          data-testid="create-cadence-button"
        >
          {t("modules.cadences.list.createCadence")}
        </Button>
      </div>

      {error && (
        <div className="p-3 mb-4 text-sm text-destructive bg-destructive/10 rounded-md">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead>
            <tr>
              <th className="px-4 py-3 min-w-[200px]">{t("modules.cadences.list.columnName")}</th>

              <th className="px-4 py-3 min-w-[160px]">
                <CadenceFilter
                  name="module"
                  value={moduleFilter}
                  options={{ all: t("modules.cadences.list.allModules"), ...moduleNameMap }}
                  onChange={setModuleFilter}
                />
              </th>

              <th className="px-4 py-3 min-w-[180px]">
                {t("modules.cadences.list.columnAudience")}
              </th>

              <th className="px-4 py-3 min-w-[120px]">
                {t("modules.cadences.list.columnRecordCount")}
              </th>

              <th className="px-4 py-3 min-w-[140px]">
                <CadenceFilter
                  name="status"
                  value={statusFilter}
                  options={{
                    all: t("modules.cadences.list.status"),
                    active: t("modules.cadences.list.statusActive"),
                    inactive: t("modules.cadences.list.statusInactive"),
                  }}
                  onChange={setStatusFilter}
                />
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border">
            {loading ? (
              <tr>
                <td colSpan={5} className="py-12 text-center text-muted-foreground">
                  <Spinner className="size-6 inline-block" />
                </td>
              </tr>
            ) : cadences.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="py-12 text-center text-muted-foreground"
                  data-testid="cadence-empty-state"
                >
                  {t("modules.cadences.list.empty")}
                </td>
              </tr>
            ) : (
              cadences.map((c) => (
                <tr
                  key={c.id}
                  className="hover:bg-muted/30 transition-colors cursor-pointer"
                  onClick={() => router.push(`/crm/${orgSlug}/settings/cadences/${c.id}`)}
                  data-testid={`cadence-row-${c.id}`}
                >
                  <td className="px-4 py-3 font-semibold text-foreground">
                    <Link
                      href={`/crm/${orgSlug}/settings/cadences/${c.id}`}
                      className="text-primary hover:underline font-semibold"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {c.name}
                    </Link>
                    {c.description && (
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                        {c.description}
                      </p>
                    )}
                  </td>

                  <td className="px-4 py-3 text-muted-foreground">
                    {moduleNameMap[c.module] ?? c.module}
                  </td>

                  <td className="px-4 py-3 text-muted-foreground">
                    {c.audience.kind === "manual"
                      ? t("modules.cadences.list.audienceManual")
                      : t("modules.cadences.dialog.customView")}
                  </td>

                  <td className="px-4 py-3 text-muted-foreground font-mono">{c.recordCount}</td>

                  <td className="px-4 py-3">
                    {c.status === "active" ? (
                      <Badge variant="success">{t("modules.cadences.list.statusActive")}</Badge>
                    ) : c.status === "inactive" ? (
                      <Badge variant="neutral">{t("modules.cadences.list.statusInactive")}</Badge>
                    ) : (
                      <Badge variant="neutral">{t("modules.cadences.list.statusDraft")}</Badge>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* C2 Create Cadence Dialog */}
      {createDialogOpen && (
        <TopAlignedModal
          isOpen={createDialogOpen}
          onOpenChange={(open) => !open && setCreateDialogOpen(false)}
          panelClassName="max-w-md w-full"
        >
          <div
            className="flex flex-col bg-popover text-popover-foreground rounded-lg shadow-xl border border-border p-6"
            role="dialog"
            aria-modal="true"
            aria-label={t("modules.cadences.dialog.title")}
            data-testid="create-cadence-dialog"
          >
            <h2 className="text-lg font-bold text-foreground mb-4">
              {t("modules.cadences.dialog.title")}
            </h2>

            {createError && (
              <div className="p-2.5 mb-3 text-xs text-destructive bg-destructive/10 rounded-md">
                {createError}
              </div>
            )}

            <div className="space-y-4">
              {/* Row 1: Cadence Name (required, focused) */}
              <div>
                <label
                  htmlFor="cadence-name-input"
                  className="block text-xs font-semibold text-muted-foreground mb-1"
                >
                  {t("modules.cadences.dialog.name")} <span className="text-destructive">*</span>
                </label>
                <input
                  id="cadence-name-input"
                  type="text"
                  className="w-full h-9 px-3 text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder={t("modules.cadences.dialog.namePlaceholder")}
                  value={cadenceName}
                  onChange={(e) => setCadenceName(e.target.value)}
                  data-testid="cadence-name-input"
                />
              </div>

              {/* Row 2: Module (required dropdown) */}
              <div>
                <label
                  htmlFor="cadence-module-select"
                  className="block text-xs font-semibold text-muted-foreground mb-1"
                >
                  {t("modules.cadences.dialog.module")} <span className="text-destructive">*</span>
                </label>
                <select
                  id="cadence-module-select"
                  className="w-full h-9 px-3 text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  value={cadenceModule}
                  onChange={(e) => {
                    const mod = e.target.value as CadenceModule | "";
                    setCadenceModule(mod);
                    if (mod === "") {
                      setCadenceAudienceType("none");
                    } else if (cadenceAudienceType === "none") {
                      setCadenceAudienceType("manual");
                    }
                  }}
                  data-testid="cadence-module-select"
                >
                  <option value="">{t("modules.cadences.dialog.modulePlaceholder")}</option>
                  {(["Leads", "Contacts", "Accounts", "Deals"] as const).map((m) => (
                    <option key={m} value={m}>
                      {moduleNameMap[m]}
                    </option>
                  ))}
                </select>
              </div>

              {/* Row 3: Description (multiline textarea) */}
              <div>
                <label
                  htmlFor="cadence-desc-input"
                  className="block text-xs font-semibold text-muted-foreground mb-1"
                >
                  {t("modules.cadences.dialog.description")}
                </label>
                <textarea
                  id="cadence-desc-input"
                  rows={3}
                  className="w-full p-2.5 text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-primary resize-y"
                  placeholder={t("modules.cadences.dialog.descriptionPlaceholder")}
                  value={cadenceDesc}
                  onChange={(e) => setCadenceDesc(e.target.value)}
                  data-testid="cadence-description-input"
                />
              </div>

              {/* Row 4: Who is this for? (disabled until module chosen) */}
              <div>
                <label
                  htmlFor="cadence-audience-select"
                  className="block text-xs font-semibold text-muted-foreground mb-1"
                >
                  {t("modules.cadences.dialog.audience")}{" "}
                  <span className="text-destructive">*</span>
                </label>
                <select
                  id="cadence-audience-select"
                  disabled={cadenceModule === ""}
                  className="w-full h-9 px-3 text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  value={cadenceAudienceType}
                  onChange={(e) =>
                    setCadenceAudienceType(e.target.value as "none" | "manual" | "custom_view")
                  }
                  data-testid="cadence-audience-select"
                >
                  <option value="none">{t("modules.cadences.dialog.audiencePlaceholder")}</option>
                  <option value="manual">{t("modules.cadences.list.audienceManual")}</option>
                  <option value="custom_view">
                    {t("modules.cadences.dialog.customView")} (
                    {cadenceModule ? moduleNameMap[cadenceModule as CadenceModule] : ""})
                  </option>
                </select>
              </div>
            </div>

            {/* Bottom-Right Cancel and Next Buttons */}
            <div className="flex items-center justify-end gap-2 mt-6 pt-4 border-t border-border">
              <Button
                variant="secondary"
                onClick={() => setCreateDialogOpen(false)}
                isDisabled={creating}
                data-testid="cadence-cancel-button"
              >
                {t("modules.cadences.dialog.cancel")}
              </Button>
              <Button
                variant="primary"
                onClick={handleCreate}
                isDisabled={!isNextValid || creating}
                data-testid="cadence-next-button"
              >
                {creating ? <Spinner className="size-4" /> : t("modules.cadences.dialog.next")}
              </Button>
            </div>
          </div>
        </TopAlignedModal>
      )}
    </div>
  );
}
