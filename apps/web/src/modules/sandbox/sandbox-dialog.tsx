"use client";

import { ENVIRONMENT_PAGES, ITEM_PAGES, LEFT_OUT_PAGES } from "@crm/core/configuration/kinds";
import type { SandboxChoices } from "@crm/core/sandbox";
import {
  SANDBOX_ADDRESS,
  SANDBOX_KINDS,
  SANDBOX_LIMITS,
  type Sandbox,
  type SandboxChange,
  type SandboxInput,
  type SandboxKind,
} from "@crm/core/sandbox/model";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import type { SandboxResult } from "./actions";
import { ItemTree } from "./item-tree";
import { usePageName } from "./page-names";
import { type PartialData, PartialDataChoice, withMandatory } from "./partial-data";

const KIND_TEXT = {
  configuration: "dataAdmin.sandbox.kindConfiguration",
  sample: "dataAdmin.sandbox.kindSample",
  partial: "dataAdmin.sandbox.kindPartial",
} as const;
const KIND_HINT = {
  configuration: "dataAdmin.sandbox.kindConfigurationHint",
  sample: "dataAdmin.sandbox.kindSampleHint",
  partial: "dataAdmin.sandbox.kindPartialHint",
} as const;

export function useKindName(): (kind: SandboxKind) => string {
  const t = useUiTranslations();
  return (kind) => t(KIND_TEXT[kind]);
}

/** Creates a sandbox, or changes the name, description and users of one. */
export function SandboxDialog({
  orgSlug,
  sandbox,
  choices,
  users,
  onCreate,
  onChange,
  onClose,
}: {
  orgSlug: string;
  sandbox: Sandbox | null;
  choices: SandboxChoices;
  users: readonly { id: string; name: string }[];
  onCreate: (input: SandboxInput) => Promise<SandboxResult>;
  onChange: (input: SandboxChange) => Promise<SandboxResult>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const pageName = usePageName();
  const kindName = useKindName();
  const title = useId();
  const [step, setStep] = useState<"form" | "items" | "partial">("form");
  const [name, setName] = useState(sandbox?.name ?? "");
  const [description, setDescription] = useState(sandbox?.description ?? "");
  const [address, setAddress] = useState("");
  const [kind, setKind] = useState<SandboxKind>("configuration");
  const [pages, setPages] = useState<readonly string[] | null>(null);
  const [partial, setPartial] = useState<PartialData>({ modules: [], recordLimit: 100 });
  const [userIds, setUserIds] = useState<readonly string[]>(
    // Whoever left the organization since is no choice any more.
    (sandbox?.userIds ?? []).filter((id) => users.some((user) => user.id === id)),
  );
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Extract<SandboxResult, { status: "error" }> | null>(null);
  const wrong = (field: string) => failure?.fieldErrors?.[field]?.[0];
  /** What was said about a field goes once the field is changed. */
  const edit =
    <T,>(field: string, set: (value: T) => void) =>
    (value: T) => {
      set(value);
      if (wrong(field) && failure) {
        const { [field]: _gone, ...others } = failure.fieldErrors ?? {};
        setFailure(Object.keys(others).length ? { ...failure, fieldErrors: others } : null);
      }
    };
  const own = ["name", "description", "address", "userIds", "modules"];
  const general =
    failure && !own.some((field) => wrong(field))
      ? (Object.values(failure.fieldErrors ?? {}).flat()[0] ?? failure.message)
      : null;
  const namesOf = (list: readonly string[]) => list.map(pageName).join(", ");

  /** What the server would refuse as well, in words that fit the field. */
  function mistakes(): Record<string, string[]> {
    return {
      ...(name.trim() ? {} : { name: [t("dataAdmin.sandbox.nameMissing")] }),
      ...(sandbox || SANDBOX_ADDRESS.test(address.trim())
        ? {}
        : { address: [t("dataAdmin.sandbox.addressWrong")] }),
      ...(userIds.length ? {} : { userIds: [t("dataAdmin.sandbox.usersMissing")] }),
    };
  }

  async function submit() {
    const fieldErrors = mistakes();
    if (Object.keys(fieldErrors).length) {
      setFailure({ status: "error", message: "", fieldErrors });
      return;
    }
    setPending(true);
    setFailure(null);
    const settings = { name, description, userIds: [...userIds] };
    try {
      const result = sandbox
        ? await onChange(settings)
        : await onCreate({
            ...settings,
            address,
            kind,
            pages: pages && [...pages],
            modules: kind === "partial" ? [...partial.modules] : [],
            recordLimit: partial.recordLimit,
          });
      if (result.status === "error") setFailure(result);
      else onClose();
    } catch {
      setFailure({ status: "error", message: t("common.error") });
    } finally {
      setPending(false);
    }
  }

  const heading =
    step === "items"
      ? "dataAdmin.sandbox.itemsTitle"
      : step === "partial"
        ? "dataAdmin.sandbox.partialTitle"
        : sandbox
          ? "dataAdmin.sandbox.editTitle"
          : "dataAdmin.sandbox.create";
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={title}
      onOpenChange={(open) => !open && !pending && onClose()}
      panelStyle={{ width: "min(720px, 95vw)" }}
    >
      <div className="max-h-[95vh] space-y-5 overflow-auto p-8 text-left">
        <h2 id={title} className="text-xl font-semibold text-text">
          {t(heading)}
        </h2>
        {step === "items" ? (
          <ItemTree
            value={pages ?? ITEM_PAGES}
            onCancel={() => setStep("form")}
            onDone={(chosen) => {
              setPages(chosen.length === ITEM_PAGES.length ? null : chosen);
              setStep("form");
            }}
          />
        ) : step === "partial" ? (
          <PartialDataChoice
            value={partial}
            choices={choices.modules}
            onCancel={() => setStep("form")}
            onDone={(value) => {
              edit("modules", setPartial)(value);
              setStep("form");
            }}
          />
        ) : (
          <form
            noValidate
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!pending) void submit();
            }}
          >
            {general && (
              <p role="alert" className="text-sm text-danger">
                {general}
              </p>
            )}
            <TextField
              label={t("dataAdmin.sandbox.name")}
              isRequired
              maxLength={SANDBOX_LIMITS.name}
              value={name}
              onChange={edit("name", setName)}
              isInvalid={!!wrong("name")}
              errorMessage={wrong("name")}
            />
            <TextArea
              label={t("dataAdmin.sandbox.description")}
              rows={2}
              maxLength={SANDBOX_LIMITS.description}
              value={description}
              onChange={edit("description", setDescription)}
              isInvalid={!!wrong("description")}
              errorMessage={wrong("description")}
            />
            {!sandbox && (
              <>
                <TextField
                  label={t("dataAdmin.sandbox.address")}
                  isRequired
                  prefix={
                    <span className="self-center ps-2 text-text-muted">{`/crm/${orgSlug}-`}</span>
                  }
                  description={t("dataAdmin.sandbox.addressHint")}
                  maxLength={39}
                  value={address}
                  onChange={edit("address", (value: string) => setAddress(value.toLowerCase()))}
                  isInvalid={!!wrong("address")}
                  errorMessage={wrong("address")}
                />
                <RadioGroup
                  label={t("dataAdmin.sandbox.kind")}
                  orientation="horizontal"
                  description={t(KIND_HINT[kind], { count: SANDBOX_LIMITS.samplePerModule })}
                  options={SANDBOX_KINDS.map((value) => ({ value, label: kindName(value) }))}
                  value={kind}
                  onChange={(value) => {
                    setKind(value as SandboxKind);
                    if (value === "partial") setStep("partial");
                  }}
                />
                {kind === "partial" && (
                  <div className="space-y-1 text-sm">
                    <p className="text-text">
                      {[...withMandatory(partial.modules, choices.modules)].length
                        ? t("dataAdmin.sandbox.modulesCount", {
                            count: withMandatory(partial.modules, choices.modules).size,
                            limit: partial.recordLimit,
                          })
                        : t("dataAdmin.sandbox.modulesNone")}
                    </p>
                    {wrong("modules") && (
                      <p role="alert" className="text-danger">
                        {wrong("modules")}
                      </p>
                    )}
                    <Button variant="secondary" onPress={() => setStep("partial")}>
                      {t("dataAdmin.sandbox.chooseModules")}
                    </Button>
                  </div>
                )}
                <div className="space-y-2">
                  <RadioGroup
                    label={t("dataAdmin.sandbox.items")}
                    orientation="horizontal"
                    options={[
                      { value: "all", label: t("dataAdmin.sandbox.all") },
                      { value: "selected", label: t("dataAdmin.sandbox.selected") },
                    ]}
                    value={pages ? "selected" : "all"}
                    onChange={(value) => (value === "all" ? setPages(null) : setStep("items"))}
                  />
                  {pages && (
                    <div className="flex items-center gap-3 text-sm text-text">
                      {t("dataAdmin.sandbox.itemsCount", { count: pages.length })}
                      <Button variant="secondary" onPress={() => setStep("items")}>
                        {t("dataAdmin.sandbox.chooseItems")}
                      </Button>
                    </div>
                  )}
                  <p className="text-sm text-text-muted">{t("dataAdmin.sandbox.products")}</p>
                  <p className="text-sm text-text-muted">
                    {t("dataAdmin.sandbox.leftOut", { pages: namesOf(LEFT_OUT_PAGES) })}
                  </p>
                  <p className="text-sm text-text-muted">
                    {t("dataAdmin.sandbox.environment", { pages: namesOf(ENVIRONMENT_PAGES) })}
                  </p>
                </div>
              </>
            )}
            <div className="space-y-1">
              <MultiSelect
                variant="users"
                showLabel
                label={t("dataAdmin.sandbox.users")}
                placeholder={t("dataAdmin.sandbox.usersPlaceholder")}
                options={users.map(({ id, name: label }) => ({ id, label }))}
                value={userIds}
                onChange={edit("userIds", setUserIds)}
              />
              {wrong("userIds") && (
                <p role="alert" className="text-sm text-danger">
                  {wrong("userIds")}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-3">
              <Button variant="secondary" isDisabled={pending} onPress={onClose}>
                {t("dataAdmin.sandbox.cancel")}
              </Button>
              <Button type="submit" isDisabled={pending}>
                {t(
                  sandbox
                    ? "dataAdmin.sandbox.save"
                    : pending
                      ? "dataAdmin.sandbox.creating"
                      : "dataAdmin.sandbox.submit",
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </TopAlignedModal>
  );
}
