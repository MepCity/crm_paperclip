"use client";

import type { DefinitionResult, OrganizationAddress } from "@crm/core/definitions";
import { searchKey } from "@crm/core/text";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass } from "@/modules/automation-rules/controls";

const transportErrorCode = "unavailable";

export interface OrganizationAddressActions {
  list?(): Promise<DefinitionResult<readonly OrganizationAddress[]>>;
  add(
    input: { displayName: string; address: string; profileIds: readonly string[] | null },
    key: string,
  ): Promise<DefinitionResult<OrganizationAddress>>;
}

const EMPTY = { displayName: "", address: "", profileIds: null as string[] | null };

export function OrganizationAddresses({
  actions,
  orgSlug,
  profiles = [],
}: {
  actions?: OrganizationAddressActions;
  orgSlug?: string;
  profiles?: readonly { id: string; name: string }[];
}) {
  const t = useUiTranslations();
  const [rows, setRows] = useState<readonly OrganizationAddress[]>([]);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(EMPTY);
  const [search, setSearch] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!actions);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload explicitly retries the same read.
  useEffect(() => {
    if (!actions) return;
    let active = true;
    setLoading(true);
    const read = actions.list
      ? actions.list()
      : fetch(`/api/definitions/${encodeURIComponent(orgSlug ?? "")}/organization-addresses`, {
          cache: "no-store",
          headers: { "X-CRM-ORG": orgSlug ?? "" },
        }).then((response): Promise<DefinitionResult<readonly OrganizationAddress[]>> => {
          if (!response.ok) throw new Error("Unavailable");
          return response.json();
        });
    read
      .then((result) => {
        if (!active) return;
        if (result.ok) {
          setRows(result.value);
          setError(null);
        } else setError(result.error.code);
      })
      .catch(() => {
        if (active) setError(transportErrorCode);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [actions, orgSlug, reload]);
  async function save() {
    if (!actions || busy) return;
    const requestKey = key ?? crypto.randomUUID();
    setKey(requestKey);
    setBusy(true);
    setError(null);
    try {
      const result = await actions.add(draft, requestKey);
      if (result.ok) {
        setRows((previous) => [...previous.filter((r) => r.id !== result.value.id), result.value]);
        setOpen(false);
      } else setError(result.error.code);
    } catch {
      setError(transportErrorCode);
    } finally {
      setBusy(false);
    }
  }
  const wanted = searchKey(search.trim());
  const shown = rows.filter((row) =>
    [row.displayName, row.address].some((text) => searchKey(text).includes(wanted)),
  );
  const usableBy = ({ profileIds }: OrganizationAddress) =>
    profileIds
      ? profiles
          .filter(({ id }) => profileIds.includes(id))
          .map(({ name }) => accessName(name, t))
          .join(", ") || t("modules.emailSettings.chosenProfiles")
      : t("modules.emailSettings.allUsers");
  const errorText =
    error &&
    t(
      error === "forbidden"
        ? "modules.definitionWrites.forbidden"
        : error === "conflict"
          ? "modules.definitionWrites.conflict"
          : error === "validation"
            ? "modules.definitionWrites.validation"
            : "modules.definitionWrites.error",
    );
  return (
    <>
      <h1 className="text-xl font-semibold">{t("modules.emailSettings.orgTitle")}</h1>
      <p className="mt-3 max-w-5xl text-md leading-relaxed">
        {t("modules.emailSettings.orgDescription")}
      </p>
      <p className="mt-4 w-fit rounded-md border border-border bg-accent-yellow/10 p-3 text-sm">
        {t("modules.definitionWrites.verificationPending")}
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <input
          type="search"
          aria-label={t("modules.emailSettings.searchAddresses")}
          placeholder={t("common.actions.search")}
          className={`${controlClass} max-w-xs`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button
          isDisabled={loading || error === "forbidden"}
          onPress={() => {
            setDraft(EMPTY);
            setKey(null);
            setError(null);
            setOpen(true);
          }}
        >
          {t("modules.emailSettings.addAddress")}
        </Button>
      </div>
      {loading && <p role="status">{t("modules.emailSettings.loading")}</p>}
      {error && !open && (
        <div>
          <p role="alert">{errorText}</p>
          <Button variant="secondary" onPress={() => setReload((n) => n + 1)}>
            {t("modules.assignment.retry")}
          </Button>
        </div>
      )}
      {rows.length > 0 && (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-left text-md">
            <thead>
              <tr className="border-b border-border">
                <th className="p-3">{t("modules.emailSettings.displayName")}</th>
                <th className="p-3">{t("modules.emailSettings.emailAddress")}</th>
                <th className="p-3">{t("modules.emailSettings.verification")}</th>
                <th className="p-3">{t("modules.emailSettings.usableBy")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id} className="border-b border-border">
                  <td className="p-3">{row.displayName}</td>
                  <td className="p-3">{row.address}</td>
                  <td className="p-3">
                    {row.status === "verified" ? (
                      <span>{t("modules.definitionWrites.verified")}</span>
                    ) : (
                      <span className="text-accent-orange">
                        {t("modules.definitionWrites.unverified")}
                      </span>
                    )}
                  </td>
                  <td className="p-3">{usableBy(row)}</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-text-muted">
                    {t("modules.emailSettings.noAddress")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <TopAlignedModal
        isOpen={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
        aria-labelledby="org-address-title"
        panelStyle={{ width: "min(600px,95vw)" }}
      >
        <form
          className="p-8 space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h2 id="org-address-title" className="text-xl font-semibold">
            {t("modules.emailSettings.addAddress")}
          </h2>
          <TextField
            label={t("modules.emailSettings.displayName")}
            isRequired
            isDisabled={busy}
            maxLength={255}
            value={draft.displayName}
            onChange={(displayName) => {
              setDraft({ ...draft, displayName });
              setKey(null);
            }}
          />
          <TextField
            label={t("modules.emailSettings.emailAddress")}
            type="email"
            isRequired
            isDisabled={busy}
            maxLength={320}
            value={draft.address}
            onChange={(address) => {
              setDraft({ ...draft, address });
              setKey(null);
            }}
          />
          {profiles.length > 0 && (
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-md">{t("modules.emailSettings.usableBy")}</legend>
              {([null, []] as const).map((start) => (
                <label key={String(start)} className="flex items-center gap-2 text-md">
                  <input
                    type="radio"
                    name="address-access"
                    checked={(draft.profileIds === null) === (start === null)}
                    onChange={() => {
                      setDraft({ ...draft, profileIds: start && [...start] });
                      setKey(null);
                    }}
                  />
                  {t(
                    start
                      ? "modules.emailSettings.chosenProfiles"
                      : "modules.emailSettings.allUsers",
                  )}
                </label>
              ))}
              {draft.profileIds && (
                <MultiSelect
                  label={t("modules.emailSettings.chosenProfiles")}
                  placeholder={t("modules.emailSettings.chooseProfiles")}
                  options={profiles.map(({ id, name }) => ({ id, label: accessName(name, t) }))}
                  value={draft.profileIds}
                  onChange={(profileIds) => {
                    setDraft({ ...draft, profileIds });
                    setKey(null);
                  }}
                />
              )}
            </fieldset>
          )}
          {error && <p role="alert">{errorText}</p>}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" isDisabled={busy} onPress={() => setOpen(false)}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              type="submit"
              isDisabled={
                busy ||
                !actions ||
                !draft.displayName.trim() ||
                !draft.address.trim() ||
                draft.profileIds?.length === 0
              }
            >
              {t("common.actions.save")}
            </Button>
          </div>
        </form>
      </TopAlignedModal>
    </>
  );
}
