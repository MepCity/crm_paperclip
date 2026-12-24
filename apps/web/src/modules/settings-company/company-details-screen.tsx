"use client";

import {
  Building2,
  Copy,
  Globe,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Printer,
  Smartphone,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { TimeZoneSelect, timeZoneLabel } from "@/components/ui/time-zone-select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { fixtureCompanyDetailsPort } from "./fixture-port";
import type { CompanyDetails, CompanyDetailsInput, CompanyDetailsPort } from "./port";

const tabs = [
  "Company Details",
  "Fiscal Year",
  "Domain Mapping",
  "Business hours",
  "Holidays",
  "Currencies",
  "Hierarchy Preference",
];
const TAB_PATHS: Readonly<Record<string, string>> = {
  "Company Details": "company-details",
  "Fiscal Year": "fiscal-year",
  "Business hours": "business-hours",
  Holidays: "holidays",
  Currencies: "currencies",
  "Hierarchy Preference": "hierarchy",
};

export function CompanyDetailsScreen({
  orgSlug,
  timeZone,
  onSaveTimeZone,
  port = fixtureCompanyDetailsPort,
  details: stored,
  onSaveDetails,
}: {
  orgSlug: string;
  /** The organization's stored zone. */
  timeZone: string;
  onSaveTimeZone(timeZone: string): Promise<ActionState>;
  port?: CompanyDetailsPort;
  /** The organization's stored details (A6-10); without them the port is read. */
  details?: CompanyDetails;
  /** Saves the name and contact data; without it the identity pencil stays disabled. */
  onSaveDetails?(input: CompanyDetailsInput): Promise<ActionState>;
}) {
  const copy = useSettingsLabel();
  const router = useRouter();
  const [details, setDetails] = useState<CompanyDetails | null>(stored ?? null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    if (stored) {
      setDetails(stored);
      return;
    }
    let live = true;
    setDetails(null);
    setError(false);
    setCopyStatus("");
    port
      .readCompanyDetails()
      .then((value) => {
        if (live) setDetails(value);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [port, stored]);

  async function copyAccessUrl() {
    if (!details) return;
    try {
      await navigator.clipboard.writeText(details.accessUrl);
      setCopyStatus(copy("Access URL copied."));
    } catch {
      setCopyStatus(copy("Access URL could not be copied."));
    }
  }

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      <nav
        aria-label={copy("Company settings")}
        className="flex flex-wrap gap-4 border-b border-border px-6"
      >
        {tabs.map((tab) =>
          tab in TAB_PATHS ? (
            <Link
              key={tab}
              href={`/crm/${orgSlug}/settings/${TAB_PATHS[tab]}`}
              aria-current={tab === "Company Details" ? "page" : undefined}
              className={`py-4 text-md ${tab === "Company Details" ? "border-b-2 border-primary font-semibold text-text" : "text-text-muted"}`}
            >
              {copy(tab)}
            </Link>
          ) : (
            <Button key={tab} variant="ghost" isDisabled className="my-2">
              {copy(tab)}
            </Button>
          ),
        )}
      </nav>
      {error ? (
        <p role="alert" className="p-8">
          {copy("Company details could not be loaded.")}
        </p>
      ) : !details ? (
        <p role="status" className="p-8">
          {copy("Loading company details…")}
        </p>
      ) : (
        <div className="space-y-10 p-8 text-md">
          {editing && onSaveDetails ? (
            <CompanyDetailsForm
              details={details}
              onSave={onSaveDetails}
              onDone={(saved) => {
                setEditing(false);
                if (saved) router.refresh();
              }}
            />
          ) : null}
          <section
            aria-label={copy("Organization identity")}
            className={`flex gap-8 ${editing ? "hidden" : ""}`}
          >
            <div
              aria-hidden="true"
              className="flex size-24 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-text-muted"
            >
              <Building2 className="size-14" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-3">
                <h2 className="break-words text-lg font-semibold">{details.name}</h2>
                <EditButton
                  label={copy("Edit organization details")}
                  onPress={onSaveDetails ? () => setEditing(true) : undefined}
                />
              </div>
              <p className="mt-1 text-text-muted">
                {copy("Org ID")}: <span className="text-text">{details.displayId}</span>
              </p>
              <dl className="mt-6 space-y-4">
                {(
                  [
                    ["Email", Mail, details.email],
                    ["Phone", Phone, details.phone],
                    ["Mobile", Smartphone, details.mobile],
                    ["Fax", Printer, details.fax],
                    ["Website", Globe, details.website],
                    ["Address", MapPin, details.address],
                  ] as const
                ).map(([label, Icon, value]) => (
                  <div key={label} className="flex min-h-5 items-center gap-3">
                    <dt>
                      <span className="sr-only">{copy(label)}</span>
                      <Icon aria-hidden="true" className="size-4 text-text-muted" />
                    </dt>
                    <dd className="break-words">
                      {value ?? <span className="sr-only">{copy("Not provided")}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>
          <section aria-labelledby="company-access-heading">
            <div className="mb-5 flex items-center gap-3">
              <h2 id="company-access-heading" className="font-semibold">
                {copy("Access URL")}
              </h2>
              <EditButton label={copy("Edit access URL")} />
            </div>
            <dl>
              <div className="flex flex-wrap items-center gap-4 md:pl-24">
                <dt className="text-text-muted">{copy("URL")}</dt>
                <dd className="flex min-w-0 items-center gap-3">
                  <span className="break-all">{details.accessUrl}</span>
                  <Button
                    variant="icon"
                    aria-label={copy("Copy access URL")}
                    onPress={copyAccessUrl}
                  >
                    <Copy aria-hidden="true" className="size-4" />
                  </Button>
                </dd>
              </div>
            </dl>
            <p role="status" className="text-sm text-text-muted">
              {copyStatus}
            </p>
          </section>
          <section aria-labelledby="company-locale-heading">
            <h2 id="company-locale-heading" className="mb-5 font-semibold">
              {copy("Locale Information")}
            </h2>
            <dl>
              <div className="flex flex-wrap items-center gap-4 md:pl-24">
                <dt className="text-text-muted">{copy("Time Zone")}</dt>
                <dd>
                  <TimeZoneSetting timeZone={timeZone} onSave={onSaveTimeZone} />
                </dd>
              </div>
            </dl>
          </section>
          <section aria-labelledby="company-license-heading">
            <h2 id="company-license-heading" className="font-semibold">
              {copy("Team Licenses")}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="text-text-muted">
                {copy(
                  "Team users can access team modules with limited access to organization modules.",
                )}
              </p>
              <Button variant="ghost" isDisabled>
                {copy("Learn More")}
              </Button>
            </div>
            <div title={copy("Team licensing management is not available in this edition.")}>
              <Button variant="relatedAction" isDisabled className="mt-5">
                {copy("Get Team User License")}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function TimeZoneSetting({
  timeZone,
  onSave,
}: {
  timeZone: string;
  onSave(timeZone: string): Promise<ActionState>;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const router = useRouter();
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const unsaved = useUnsavedChanges(draft !== null && draft !== timeZone);
  async function save() {
    if (draft === null) return;
    setPending(true);
    setFailed(false);
    const result = await onSave(draft).catch(() => null);
    setPending(false);
    if (result?.status !== "success") {
      setFailed(true);
      return;
    }
    await unsaved.settle();
    setDraft(null);
    router.refresh();
  }
  if (draft === null)
    return (
      <div className="flex items-center gap-3">
        <span data-testid="organization-time-zone">{timeZoneLabel(timeZone)}</span>
        <Button
          variant="icon"
          aria-label={copy("Edit time zone")}
          onPress={() => setDraft(timeZone)}
        >
          <Pencil aria-hidden="true" className="size-4" />
        </Button>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-3">
      {unsaved.dialog}
      <label className="sr-only" htmlFor="organization-time-zone">
        {copy("Time Zone")}
      </label>
      <TimeZoneSelect
        id="organization-time-zone"
        value={draft}
        onChange={setDraft}
        disabled={pending}
      />
      <Button isPending={pending} onPress={() => void save()}>
        {t("common.actions.save")}
      </Button>
      <Button variant="secondary" isDisabled={pending} onPress={() => setDraft(null)}>
        {t("common.actions.cancel")}
      </Button>
      {failed && <p role="alert">{t("settings.saveError")}</p>}
    </div>
  );
}

const FIELDS = [
  ["email", "Email", "email"],
  ["phone", "Phone", "tel"],
  ["mobile", "Mobile", "tel"],
  ["fax", "Fax", "tel"],
  ["website", "Website", "url"],
  ["address", "Address", "text"],
] as const;

/** Name and contact data of the organization; the server checks and stores them (A6-10). */
function CompanyDetailsForm({
  details,
  onSave,
  onDone,
}: {
  details: CompanyDetails;
  onSave(input: CompanyDetailsInput): Promise<ActionState>;
  onDone(saved: boolean): void;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const [draft, setDraft] = useState<CompanyDetailsInput>({
    name: details.name,
    email: details.email ?? "",
    phone: details.phone ?? "",
    mobile: details.mobile ?? "",
    fax: details.fax ?? "",
    website: details.website ?? "",
    address: details.address ?? "",
  });
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ message: string; fields: Record<string, string[]> }>();
  const [changed] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  async function save() {
    setPending(true);
    setFailure(undefined);
    const result = await onSave(draft).catch(() => null);
    setPending(false);
    if (result?.status === "success") {
      await unsaved.settle();
      onDone(true);
    } else
      setFailure({
        message: result?.status === "error" ? result.message : t("settings.saveError"),
        fields: result?.status === "error" ? (result.fieldErrors ?? {}) : {},
      });
  }
  const field = (key: keyof CompanyDetailsInput, label: string, type: string) => (
    <label key={key} className="flex flex-col gap-1 text-sm font-semibold text-text">
      {label}
      <input
        type={type}
        name={key}
        value={draft[key] ?? ""}
        disabled={pending}
        aria-invalid={failure?.fields[key] ? true : undefined}
        onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
        className="rounded-md border border-control-border bg-surface px-3 py-2 text-md font-normal"
      />
      {failure?.fields[key]?.map((message) => (
        <span key={message} className="text-sm font-normal text-danger">
          {message}
        </span>
      ))}
    </label>
  );
  return (
    <form
      aria-label={copy("Edit organization details")}
      className="grid max-w-2xl grid-cols-1 gap-4 md:grid-cols-2"
      // The server checks every field and names what is wrong, in the interface language.
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {unsaved.dialog}
      {field("name", t("settings.companyDetails.name"), "text")}
      {FIELDS.map(([key, label, type]) => field(key, copy(label), type))}
      {failure ? (
        <p role="alert" className="text-sm text-danger md:col-span-2">
          {failure.message}
        </p>
      ) : null}
      <div className="flex gap-3 md:col-span-2">
        <Button type="submit" isPending={pending}>
          {t("common.actions.save")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={pending}
          onPress={() => leaveOpenForms(() => onDone(false))}
        >
          {t("common.actions.cancel")}
        </Button>
      </div>
    </form>
  );
}

function EditButton({ label, onPress }: { label: string; onPress?: () => void }) {
  return (
    <Button variant="icon" aria-label={label} isDisabled={!onPress} onPress={onPress}>
      <Pencil aria-hidden="true" className="size-4" />
    </Button>
  );
}
