"use client";

import { isAppError, ValidationError } from "@crm/core/errors";
import type {
  ConvertLeadInput,
  ConvertTarget,
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  ModuleRecordReference,
} from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { DateField, FieldInput } from "@/components/records/form/field-input";
import { validationLookupMessage } from "@/components/records/form/form-validation";
import { OwnerThresholdNotice } from "@/components/records/form/owner-threshold-notice";
import { SelectUserDialog } from "@/components/records/form/select-user-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useAdminPermission } from "@/lib/access";
import {
  useConvertLead,
  useModule,
  useRecord,
  useUserNames,
  useUsers,
} from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { isCalendarDate } from "@/lib/records/calendar-date";
import { dealStart } from "@/lib/records/deal-start";
import { currencySymbol } from "@/lib/records/record-format";
import { ConvertedLeadNotice } from "./converted-lead-notice";
import { type LeadMatch, useLeadMatches } from "./lead-matches";

type Mode = "new" | "existing";
const NO_ROLE = "-None-";
const asReference = (value: FieldValue): ModuleRecordReference | null =>
  value && typeof value === "object" && "module" in value && "id" in value
    ? (value as ModuleRecordReference)
    : null;
type DealErrors = Partial<Record<"Amount" | "Deal_Name" | "Closing_Date" | "Stage", string>>;

const lookupField = (module: ModuleApiName, label: string, required = true): FieldDefinition => ({
  apiName: `convert-${module}`,
  label,
  dataType: "lookup",
  lookup: { module },
  required,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
});

function TargetChoice({
  module,
  mode,
  onMode,
  name,
  matches,
  matchReason,
  existing,
  onExisting,
  existingError,
}: {
  module: "Accounts" | "Contacts";
  mode: Mode;
  onMode: (mode: Mode) => void;
  name: string;
  matches: readonly LeadMatch[];
  matchReason: string;
  existing: FieldValue;
  onExisting: (value: FieldValue) => void;
  existingError?: string;
}) {
  const t = useUiTranslations();
  const ownerNames = useUserNames();
  const [expanded, setExpanded] = useState(false);
  const label =
    module === "Accounts"
      ? t("records.convert.createNewAccount")
      : t("records.convert.createNewContact");
  return (
    <div className="flex flex-col gap-2" data-convert-target={module}>
      {matches.length ? (
        <div role="status" data-convert-matches className="flex flex-col items-start gap-1 text-md">
          <span>{matchReason}</span>
          {matches.map((match) => (
            <Button
              key={match.reference.id}
              variant="ghost"
              size="compact"
              className="px-0 text-primary max-md:max-w-full max-md:wrap-anywhere max-md:whitespace-normal"
              onPress={() => {
                onMode("existing");
                onExisting(match.reference);
              }}
            >
              {t("records.convert.useExisting", {
                name: match.detail
                  ? `${match.reference.name} (${match.detail})`
                  : (match.reference.name ?? ""),
              })}
            </Button>
          ))}
        </div>
      ) : null}
      {expanded || matches.length || mode === "existing" ? (
        <RadioGroup
          label={
            module === "Accounts" ? t("records.convert.account") : t("records.convert.contact")
          }
          orientation="horizontal"
          value={mode}
          onChange={(value) => onMode(value as Mode)}
          options={[
            { value: "new", label },
            { value: "existing", label: t("records.convert.chooseExisting") },
          ]}
        />
      ) : null}
      {mode === "new" ? (
        <div className="flex items-center gap-2 text-md max-md:flex-wrap">
          <span>{label}</span>
          <Button
            variant="ghost"
            size="compact"
            onPress={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            aria-label={`${label}: ${name}`}
            className="rounded-[3px] bg-(--color-control-border) px-2 font-normal max-md:max-w-full max-md:wrap-anywhere max-md:whitespace-normal"
            data-convert-chip
          >
            {name || "—"}
          </Button>
        </div>
      ) : (
        <div className="w-[390px] max-md:max-w-full">
          <FieldInput
            field={lookupField(
              module,
              module === "Accounts"
                ? t("records.convert.existingAccount")
                : t("records.convert.existingContact"),
            )}
            value={existing}
            onChange={onExisting}
            errorMessage={existingError}
            lookupOwnerNames={ownerNames}
          />
        </div>
      )}
    </div>
  );
}

export function LeadConvertScreen({ orgSlug, recordId }: { orgSlug: string; recordId: string }) {
  const t = useUiTranslations();
  const mayMapFields = useAdminPermission("moduleCustomization");
  const router = useRouter();
  const orgFormat = useFormat();
  const lead = useRecord("Leads", recordId);
  const dealModule = useModule("Deals");
  const roleModule = useModule("Contact_Roles");
  const users = useUsers();
  const ownerNames = useUserNames();
  const matches = useLeadMatches(lead.data);
  const convert = useConvertLead();
  const [accountMode, setAccountMode] = useState<Mode>("new");
  const [contactMode, setContactMode] = useState<Mode>("new");
  const [existingAccount, setExistingAccount] = useState<FieldValue>(null);
  const [existingContact, setExistingContact] = useState<FieldValue>(null);
  const [campaign, setCampaign] = useState<FieldValue>(null);
  const [contactRole, setContactRole] = useState(NO_ROLE);
  const [pickedOwner, setPickedOwner] = useState<string | null>(null);
  const [ownerPickerOpen, setOwnerPickerOpen] = useState(false);
  const [withDeal, setWithDeal] = useState(false);
  const [amount, setAmount] = useState<DecimalValue>(null);
  const [dealName, setDealName] = useState<string | null>(null);
  const [closingDate, setClosingDate] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [dealErrors, setDealErrors] = useState<DealErrors>({});
  const [existingErrors, setExistingErrors] = useState<{ account?: string; contact?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);

  const leadPath = moduleRecordPath(orgSlug, "Leads", recordId);
  const fields = lead.data?.fields;
  const company = String(fields?.Company ?? "");
  const fullName = String(fields?.Full_Name ?? "");
  const leadOwnerId = typeof fields?.Owner === "string" ? fields.Owner : null;
  const ownerId = pickedOwner ?? leadOwnerId;
  const ownerName = users.data?.find((user) => user.userId === ownerId)?.name ?? ownerId ?? "";
  const start = dealStart(dealModule.data, { pipeline, stage });
  const { stages: stageOptions, stage: effectiveStage } = start;
  const roleOptions = useMemo(
    () => [
      { storedValue: NO_ROLE, displayValue: t("records.convert.noRole") },
      ...(
        roleModule.data?.fields.find((field) => field.apiName === "Contact_Role")?.picklist ?? []
      ).filter((option) => option.storedValue !== NO_ROLE),
    ],
    [roleModule.data, t],
  );
  const campaignLabel = t("records.convert.campaignSource");
  const [campaignInvalid, setCampaignInvalid] = useState<string>();
  const effectiveDealName = dealName ?? company;

  const chooseContact = (value: FieldValue) => {
    setExistingContact(value);
    const contactAccount = value
      ? matches.contacts.find((match) => match.reference.id === asReference(value)?.id)?.account
      : null;
    // An existing contact keeps its own account, so do not create a second one next to it.
    if (contactAccount && !accountTouched.current) {
      setAccountMode("existing");
      setExistingAccount(contactAccount);
    }
  };
  const accountTouched = useRef(false);
  const contactTouched = useRef(false);
  // Emails are unique on contacts: with a known email a new contact cannot be created.
  const knownContact = matches.contactByEmail ? matches.contacts[0]?.reference : undefined;
  const offered = useRef(chooseContact);
  offered.current = chooseContact;
  useEffect(() => {
    if (!knownContact || contactTouched.current) return;
    setContactMode("existing");
    offered.current(knownContact);
  }, [knownContact]);

  if (lead.isError)
    return (
      <div className="p-8 text-md text-danger" role="alert">
        {t("crm.convert.loadError")}
      </div>
    );
  if (!fields) return <div className="p-8 text-md text-text-muted">{t("crm.convert.loading")}</div>;

  const cancel = () => router.push(leadPath);
  if (lead.data && fields.Converted__s === true && !convert.isPending && !convert.isSuccess)
    return <ConvertedLeadNotice orgSlug={orgSlug} lead={lead.data} />;

  const submit = async () => {
    if (convert.isPending || convert.isSuccess) return;
    setFormError(null);
    const accountId = asReference(existingAccount)?.id ?? null;
    const contactId = asReference(existingContact)?.id ?? null;
    const nextDealErrors: DealErrors = {};
    if (withDeal) {
      if (!effectiveDealName.trim()) nextDealErrors.Deal_Name = t("crm.convert.dealNameRequired");
      if (typeof amount === "string")
        nextDealErrors.Amount = t("records.form.fieldInvalid", {
          field: t("records.convert.amount"),
        });
      if (!closingDate) nextDealErrors.Closing_Date = t("crm.convert.closingDateRequired");
      else if (!isCalendarDate(closingDate))
        nextDealErrors.Closing_Date = t("records.form.fieldInvalid", {
          field: t("records.convert.closingDate"),
        });
      if (!effectiveStage) nextDealErrors.Stage = t("crm.convert.stageRequired");
    }
    const campaignError =
      withDeal && typeof campaign === "string" ? validationLookupMessage(campaignLabel) : undefined;
    setCampaignInvalid(campaignError);
    const nextExisting = {
      ...(accountMode === "existing" && !accountId
        ? { account: t("records.convert.accountRequired") }
        : {}),
      ...(contactMode === "existing" && !contactId
        ? { contact: t("records.convert.contactRequired") }
        : {}),
    };
    setDealErrors(nextDealErrors);
    setExistingErrors(nextExisting);
    if (Object.keys(nextDealErrors).length || Object.keys(nextExisting).length || campaignError)
      return;

    const ownerInput: Record<string, FieldValue> =
      pickedOwner && pickedOwner !== leadOwnerId ? { Owner: pickedOwner } : {};
    const target = (mode: Mode, id: string | null): ConvertTarget =>
      mode === "existing" && id ? { reuseId: id } : { create: ownerInput };
    const input: ConvertLeadInput = {
      // Without a company there is nothing to name a new account after.
      ...(accountMode === "existing" || company ? { account: target(accountMode, accountId) } : {}),
      contact: target(contactMode, contactId),
      ...(withDeal
        ? {
            deal: {
              create: {
                ...ownerInput,
                Deal_Name: effectiveDealName.trim(),
                Closing_Date: closingDate,
                ...start.fields,
                ...(amount === null ? {} : { Amount: amount }),
                ...(asReference(campaign) ? { Campaign_Source: campaign } : {}),
              },
            },
            ...(contactRole === NO_ROLE ? {} : { contactRole }),
          }
        : {}),
    };
    try {
      const result = await convert.mutateAsync({ leadId: recordId, input });
      toast({
        variant: "success",
        title: t("crm.convert.converted"),
        message: t("crm.convert.convertedMessage", { name: fullName }),
      });
      router.push(
        result.contactId ? moduleRecordPath(orgSlug, "Contacts", result.contactId) : leadPath,
      );
    } catch (error) {
      if (error instanceof ValidationError) {
        const dealFieldErrors: DealErrors = {};
        for (const key of ["Deal_Name", "Closing_Date", "Stage"] as const)
          if (error.fieldErrors[key]?.[0]) dealFieldErrors[key] = error.fieldErrors[key][0];
        setDealErrors(dealFieldErrors);
      }
      const message =
        isAppError(error) && error.code === "unauthenticated"
          ? t("records.form.sessionExpired")
          : error instanceof Error
            ? error.message
            : t("crm.convert.failedMessage");
      setFormError(message);
      toast({ variant: "danger", title: t("crm.convert.failed"), message });
    }
  };

  return (
    <div data-lead-convert className="flex min-h-full bg-surface text-text">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-panel-border px-8 max-md:h-auto max-md:flex-wrap max-md:px-3 max-md:py-2">
          <h1 className="text-xl font-bold">{t("records.convert.title")}</h1>
          <span className="text-md font-semibold text-text-muted max-md:wrap-anywhere">
            ({fullName}
            {company ? ` - ${company}` : ""})
          </span>
        </header>
        <form
          className="flex max-w-[845px] flex-col gap-3 px-8 py-8 max-md:px-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {formError ? (
            <p role="alert" data-convert-error className="text-md text-danger">
              {formError}
            </p>
          ) : null}
          <TargetChoice
            module="Accounts"
            mode={accountMode}
            onMode={(mode) => {
              accountTouched.current = true;
              setAccountMode(mode);
            }}
            name={company}
            matches={matches.accounts}
            matchReason={t("records.convert.accountExists", { name: company })}
            existing={existingAccount}
            onExisting={(value) => {
              accountTouched.current = true;
              setExistingAccount(value);
              setExistingErrors((previous) => ({ ...previous, account: undefined }));
            }}
            existingError={existingErrors.account}
          />
          <TargetChoice
            module="Contacts"
            mode={contactMode}
            onMode={(mode) => {
              contactTouched.current = true;
              setContactMode(mode);
            }}
            name={fullName}
            matches={matches.contacts}
            matchReason={
              matches.contactByEmail
                ? t("records.convert.contactEmailExists", { email: String(fields.Email ?? "") })
                : t("records.convert.contactNameExists", { name: fullName })
            }
            existing={existingContact}
            onExisting={(value) => {
              contactTouched.current = true;
              chooseContact(value);
              setExistingErrors((previous) => ({ ...previous, contact: undefined }));
            }}
            existingError={existingErrors.contact}
          />
          <Checkbox
            className="mt-7 mb-4"
            label={t("records.convert.createDeal")}
            isSelected={withDeal}
            onChange={setWithDeal}
          />
          {withDeal ? (
            <div data-convert-deal className="flex w-[600px] flex-col gap-4 max-md:max-w-full">
              <DecimalField
                label={t("records.convert.amount")}
                prefix={currencySymbol(orgFormat, fields)}
                value={amount}
                onChange={setAmount}
                maximumFractionDigits={2}
                errorMessage={dealErrors.Amount}
                isInvalid={Boolean(dealErrors.Amount)}
              />
              <TextField
                label={t("records.convert.dealName")}
                isRequired
                value={effectiveDealName}
                onChange={setDealName}
                errorMessage={dealErrors.Deal_Name}
                isInvalid={Boolean(dealErrors.Deal_Name)}
              />
              <DateField
                label={t("records.convert.closingDate")}
                isRequired
                value={closingDate ?? ""}
                onModelChange={setClosingDate}
                errorMessage={dealErrors.Closing_Date}
                isInvalid={Boolean(dealErrors.Closing_Date)}
              />
              {start.pipelines.length ? (
                <Select
                  label={t("settings.pipelines.choose")}
                  isRequired
                  items={start.pipelines}
                  selectedKey={start.pipeline ?? null}
                  onSelectionChange={(key) => setPipeline(key === null ? null : String(key))}
                >
                  {(item) => <SelectItem id={item.id}>{item.label}</SelectItem>}
                </Select>
              ) : null}
              <Select
                label={t("records.convert.stage")}
                isRequired
                items={stageOptions.map((option) => ({ ...option, id: option.storedValue }))}
                selectedKey={effectiveStage}
                onSelectionChange={(key) => setStage(key === null ? null : String(key))}
                errorMessage={dealErrors.Stage}
                isInvalid={Boolean(dealErrors.Stage)}
              >
                {(item) => <SelectItem id={item.id}>{item.displayValue}</SelectItem>}
              </Select>
              <FieldInput
                field={lookupField("Campaigns", campaignLabel, false)}
                lookupOwnerNames={ownerNames}
                value={campaign}
                onChange={(value) => {
                  setCampaign(value);
                  setCampaignInvalid(undefined);
                }}
                errorMessage={campaignInvalid}
              />
              <Select
                label={t("records.convert.contactRole")}
                items={roleOptions.map((option) => ({ ...option, id: option.storedValue }))}
                selectedKey={contactRole}
                onSelectionChange={(key) => setContactRole(key === null ? NO_ROLE : String(key))}
              >
                {(item) => <SelectItem id={item.id}>{item.displayValue}</SelectItem>}
              </Select>
            </div>
          ) : null}
          <div className="mb-10 flex w-[220px] items-end gap-2 max-md:w-full max-md:[&>div]:min-w-0 max-md:[&>div]:flex-1">
            <TextField
              label={t("records.convert.ownerOfNewRecords")}
              value={ownerName}
              isReadOnly
            />
            <Button
              variant="icon"
              aria-label={t("records.list.openOwnerPicker")}
              isDisabled={!users.data?.length}
              onPress={() => setOwnerPickerOpen(true)}
            >
              <Icons.users aria-hidden className="size-4" />
            </Button>
          </div>
          {(["Accounts", "Contacts"] as const).map((target) => (
            <OwnerThresholdNotice
              key={target}
              module={target}
              ownerId={ownerId}
              users={users.data?.map(({ userId: id, name }) => ({ id, name }))}
            />
          ))}
          <div className="flex items-center gap-3 max-md:flex-wrap">
            <Button
              type="submit"
              variant="recordPrimary"
              size="record"
              isDisabled={convert.isPending || convert.isSuccess}
            >
              {t("records.convert.convertButton")}
            </Button>
            <Button variant="recordSecondary" size="record" onPress={cancel}>
              {t("records.convert.cancelButton")}
            </Button>
          </div>
        </form>
        {ownerPickerOpen ? (
          <SelectUserDialog
            title={t("records.dialogs.selectUser")}
            searchLabel={t("records.list.searchUsers")}
            searchPlaceholder={t("records.list.searchUsers")}
            selectedUserLabel={t("work.selectUser.selected")}
            selectColumnLabel={t("work.selectUser.select")}
            columnUserName={t("work.selectUser.userName")}
            columnAvatarLabel={t("work.selectUser.avatar")}
            columnRole={t("work.selectUser.role")}
            columnEmail={t("work.selectUser.email")}
            columnProfile={t("work.selectUser.profile")}
            cancelLabel={t("common.actions.cancel")}
            doneLabel={t("work.selectUser.done")}
            users={(users.data ?? []).map((user) => ({
              id: user.userId,
              name: user.name,
              email: user.email,
            }))}
            selectedId={ownerId ?? ""}
            onCancel={() => setOwnerPickerOpen(false)}
            onDone={(id) => {
              setPickedOwner(id);
              setOwnerPickerOpen(false);
            }}
          />
        ) : null}
      </div>
      <aside className="mt-[52px] w-[300px] shrink-0 border-l border-panel-border px-4 py-2">
        <h2 className="text-md font-semibold">{t("records.convert.quickLinks")}</h2>
        {mayMapFields ? (
          <Link
            href={`/crm/${orgSlug}/settings/modules/Leads/conversion-mapping`}
            variant="body"
            className="mt-3 block text-md text-primary hover:underline"
          >
            {t("records.convert.conversionMapping")}
          </Link>
        ) : null}
        <Button variant="ghost" laterModule="P3" className="mt-2">
          <Icons.help aria-hidden className="size-4" />
          {t("shell.help")}
        </Button>
      </aside>
    </div>
  );
}
