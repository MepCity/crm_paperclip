"use client";

import type { FileUse, ModuleUse, OwnerUse, StorageReport } from "@crm/core/data-admin";
import { formatNumber } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useRef, useState } from "react";
import type { BinMutationResult } from "@/components/records/recycle-bin/contracts";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useByteSize } from "./byte-size";

type StorageTab = "data" | "file" | "mail";
const USE_KEYS = {
  record_attachments: "dataAdmin.storage.useRecordAttachments",
  note_attachments: "dataAdmin.storage.useNoteAttachments",
  field_images: "dataAdmin.storage.useFieldImages",
  field_files: "dataAdmin.storage.useFieldFiles",
  documents: "dataAdmin.storage.useDocuments",
  email_templates: "dataAdmin.storage.useEmailTemplates",
  inventory_templates: "dataAdmin.storage.useInventoryTemplates",
  unused: "dataAdmin.storage.useUnused",
} as const satisfies Record<FileUse, string>;
/** Tables behind the record pages; they have no name of their own in the metadata. */
const TECHNICAL = {
  Attachments: "dataAdmin.storage.attachmentRows",
  DealHistory: "dataAdmin.storage.dealHistory",
} as const;

function Total({ label, value, more }: { label: string; value: string; more: string }) {
  return (
    <div className="w-fit rounded-lg border border-border px-5 py-4">
      <p className="text-sm text-text-muted">{label}</p>
      <p className="text-2xl font-semibold text-text">{value}</p>
      <p className="text-sm text-text-muted">{more}</p>
    </div>
  );
}

function UseTable({
  name,
  count,
  rows,
  empty,
}: {
  name: ReactNode;
  count: string;
  rows: readonly { id: string; name: ReactNode; count: number; bytes: number }[];
  empty: string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const bytes = useByteSize();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{name}</TableHead>
          <TableHead className="text-right">{count}</TableHead>
          <TableHead className="text-right">{t("dataAdmin.storage.size")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={3} emptyMessage={empty}>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell>{row.name}</TableCell>
            <TableCell className="text-right">{formatNumber(row.count, format)}</TableCell>
            <TableCell className="text-right">{bytes(row.bytes)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function StorageIntro({ children, onRefresh }: { children: ReactNode; onRefresh: () => void }) {
  const t = useUiTranslations();
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <p className="max-w-4xl text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
        {children}
      </p>
      <Button
        variant="icon"
        size="listIcon"
        aria-label={t("dataAdmin.storage.refresh")}
        onPress={onRefresh}
      >
        <Icons.refresh className="size-4" aria-hidden />
      </Button>
    </div>
  );
}

function ModuleSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(Boolean(value));
  const trigger = useRef<HTMLButtonElement>(null);
  const fieldId = useId();
  const label = t("dataAdmin.storage.search");
  const close = () => {
    onChange("");
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {t("dataAdmin.storage.module")}
      <Button
        ref={trigger}
        variant="icon"
        size="listIcon"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? fieldId : undefined}
        onPress={() => (open ? close() : setOpen(true))}
      >
        <Icons.filterSearch className="size-4" aria-hidden />
      </Button>
      {open && (
        <SettingsListSearch
          id={fieldId}
          ref={focusSearch}
          label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") close();
          }}
        />
      )}
    </div>
  );
}

function focusSearch(input: HTMLInputElement | null) {
  input?.focus();
}

export function StorageScreen({
  orgSlug,
  report,
  users,
  tab,
  emptyBin,
}: {
  orgSlug: string;
  report: StorageReport;
  users: Readonly<Record<string, string>>;
  tab: StorageTab;
  emptyBin: () => Promise<BinMutationResult>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const bytes = useByteSize();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [emptying, setEmptying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data, files, mail } = report;

  const moduleName = ({ module, label }: ModuleUse) =>
    module in TECHNICAL
      ? t(TECHNICAL[module as keyof typeof TECHNICAL])
      : display.getModulePlural(module, label);
  const ownerRows = (owners: readonly OwnerUse[]) =>
    owners.map((owner) => ({
      ...owner,
      id: owner.userId ?? "",
      name: owner.userId
        ? (users[owner.userId] ?? t("dataAdmin.storage.formerUser"))
        : t("dataAdmin.storage.noOwner"),
    }));
  const language = format.language === "tr" ? "tr" : "en";
  const wanted = search.trim().toLocaleLowerCase(language);
  const shown = data.modules.filter((module) =>
    moduleName(module).toLocaleLowerCase(language).includes(wanted),
  );
  const chosen = data.modules.find(({ module }) => module === open);
  const count = (value: number) => formatNumber(value, format);

  return (
    <div className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      <Tabs defaultSelectedKey={tab}>
        <TabList aria-label={t("dataAdmin.storage.title")}>
          <Tab id="data">{t("dataAdmin.storage.dataTab")}</Tab>
          <Tab id="file">{t("dataAdmin.storage.fileTab")}</Tab>
          <Tab id="mail">{t("dataAdmin.storage.mailTab")}</Tab>
        </TabList>
        <TabPanel id="data">
          <StorageIntro onRefresh={() => router.refresh()}>
            {t("dataAdmin.storage.dataHelp")}
          </StorageIntro>
          <div className="mb-6 flex flex-wrap items-stretch gap-4">
            <Total
              label={t("dataAdmin.storage.used")}
              value={bytes(data.bytes)}
              more={t("dataAdmin.storage.recordCount", { count: count(data.count) })}
            />
            <section className="max-w-3xl rounded-lg border border-border bg-(--color-settings-storage-notice) p-4">
              <h3 className="mb-2 text-md font-semibold text-text">
                {t("dataAdmin.storage.freeUp", { size: bytes(data.bin.bytes) })}
              </h3>
              {error && (
                <p role="alert" className="mb-2 text-sm text-danger">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <span>{t("dataAdmin.storage.bin")}</span>
                <span className="text-text-muted">
                  {t("dataAdmin.storage.recordCount", { count: count(data.bin.count) })},{" "}
                  {bytes(data.bin.bytes)}
                </span>
                <Link href={`/crm/${orgSlug}/settings/recycle-bin`} className="text-primary-hover!">
                  {t("dataAdmin.storage.show")}
                </Link>
                <Button
                  variant="secondary"
                  size="sm"
                  isDisabled={data.bin.count === 0}
                  onPress={() => setEmptying(true)}
                >
                  {t("dataAdmin.storage.emptyBin")}
                </Button>
              </div>
            </section>
          </div>
          {chosen ? (
            <section>
              <div className="mb-3 flex items-center gap-4">
                <h3 className="text-lg font-semibold text-text">
                  {t("dataAdmin.storage.owners", { module: moduleName(chosen) })}
                </h3>
                <Button variant="secondary" size="sm" onPress={() => setOpen(null)}>
                  {t("dataAdmin.storage.back")}
                </Button>
              </div>
              <p className="mb-3 text-sm text-text-muted">{t("dataAdmin.storage.ownersHelp")}</p>
              <UseTable
                name={t("dataAdmin.storage.user")}
                count={t("dataAdmin.storage.records")}
                rows={ownerRows(chosen.owners)}
                empty={t("dataAdmin.storage.nothing")}
              />
            </section>
          ) : (
            <section>
              <h3 className="mb-3 text-lg font-semibold text-text">
                {t("dataAdmin.storage.details")}
              </h3>
              <UseTable
                name={<ModuleSearch value={search} onChange={setSearch} />}
                count={t("dataAdmin.storage.records")}
                rows={shown.map((module) => ({
                  ...module,
                  id: module.module,
                  name: (
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={() => setOpen(module.module)}
                    >
                      {moduleName(module)}
                    </button>
                  ),
                }))}
                empty={t("dataAdmin.storage.noModule")}
              />
              <p className="mt-3 text-sm text-text-muted">
                {t("dataAdmin.storage.other", { size: bytes(data.other.bytes) })}
              </p>
            </section>
          )}
        </TabPanel>
        <TabPanel id="file">
          <StorageIntro onRefresh={() => router.refresh()}>
            {t("dataAdmin.storage.fileHelp")}
          </StorageIntro>
          <Total
            label={t("dataAdmin.storage.used")}
            value={bytes(files.bytes)}
            more={t("dataAdmin.storage.fileCount", { count: count(files.count) })}
          />
          <div className="mt-6 flex flex-col gap-6">
            <UseTable
              name={t("dataAdmin.storage.use")}
              count={t("dataAdmin.storage.files")}
              rows={files.uses.map((use) => ({ ...use, id: use.use, name: t(USE_KEYS[use.use]) }))}
              empty={t("dataAdmin.storage.nothing")}
            />
            <p className="text-sm text-text-muted">
              {t("dataAdmin.storage.binFiles", {
                count: count(files.bin.count),
                size: bytes(files.bin.bytes),
              })}
            </p>
            <UseTable
              name={t("dataAdmin.storage.user")}
              count={t("dataAdmin.storage.files")}
              rows={ownerRows(files.users)}
              empty={t("dataAdmin.storage.nothing")}
            />
          </div>
        </TabPanel>
        <TabPanel id="mail">
          <StorageIntro onRefresh={() => router.refresh()}>
            {t("dataAdmin.storage.mailHelp")}
          </StorageIntro>
          <Total
            label={t("dataAdmin.storage.used")}
            value={bytes(mail.bytes)}
            more={t("dataAdmin.storage.mailCount", { count: count(mail.count) })}
          />
          <div className="mt-6">
            <UseTable
              name={t("dataAdmin.storage.user")}
              count={t("dataAdmin.storage.drafts")}
              rows={ownerRows(mail.users)}
              empty={t("dataAdmin.storage.nothing")}
            />
          </div>
        </TabPanel>
      </Tabs>
      <ConfirmDialog
        isOpen={emptying}
        onOpenChange={setEmptying}
        tone="danger"
        title={t("dataAdmin.storage.emptyTitle")}
        message={t("dataAdmin.storage.emptyText", { count: count(data.bin.count) })}
        confirmLabel={t("dataAdmin.storage.emptyBin")}
        cancelLabel={t("dataAdmin.backup.cancel")}
        onConfirm={async () => {
          setError(null);
          const result = await emptyBin().catch(() => null);
          if (result?.status === "success") router.refresh();
          else setError(result?.message ?? t("common.error"));
        }}
      />
    </div>
  );
}
