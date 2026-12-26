"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  type Charset,
  type CsvDelimiter,
  codeMessage,
  fileTypes,
  MAX_FILE_BYTES,
  type TransferModule,
} from "./types";

const CHARSETS: readonly { id: Charset; name: string }[] = [
  { id: "UTF-8", name: "UTF-8" },
  { id: "WINDOWS-1254", name: "Windows-1254" },
  { id: "ISO-8859-9", name: "ISO-8859-9" },
  { id: "ISO-8859-1", name: "ISO-8859-1" },
];
const DELIMITER_KEYS = {
  auto: "records.transfer.delimiterAuto",
  ",": "records.transfer.delimiterComma",
  ";": "records.transfer.delimiterSemicolon",
  "\t": "records.transfer.delimiterTab",
} as const;

export interface UploadStepProps {
  module: TransferModule;
  file: File | null;
  charset: Charset;
  delimiter?: CsvDelimiter | "auto";
  onDelimiterChange?(delimiter: CsvDelimiter | "auto"): void;
  error: string | null;
  sampleCsvUrl?: string | undefined;
  dependentField?: string;
  groupLabel?: string;
  sampleXlsxUrl?: string | undefined;
  /** The sheets of the chosen spreadsheet, once it was read. */
  sheets?: readonly string[] | undefined;
  sheet?: string | undefined;
  onSheetChange?(sheet: string): void;
  disabled?: boolean;
  onFileChange(file: File | null): void;
  onCharsetChange(charset: Charset): void;
  onError(message: string | null): void;
}

export function UploadStep(props: UploadStepProps) {
  const { file, charset, error, sampleCsvUrl, disabled, onFileChange, onCharsetChange, onError } =
    props;
  const t = useUiTranslations();
  const types = fileTypes(props.module).filter((type) => !props.dependentField || type !== ".vcf");
  const vcf = types.includes(".vcf");
  const ending = file?.name.toLowerCase().split(".").pop();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function accept(candidate: File | undefined) {
    if (!candidate) return;
    const name = candidate.name.toLowerCase();
    if (!types.some((type) => name.endsWith(type))) {
      onFileChange(null);
      onError(
        name.endsWith(".xls")
          ? (codeMessage("old_spreadsheet", t) ?? null)
          : t(vcf ? "records.transfer.onlyTypesVcf" : "records.transfer.onlyTypes"),
      );
      return;
    }
    if (candidate.size > MAX_FILE_BYTES) {
      onFileChange(null);
      onError(codeMessage("file_too_large", t) ?? null);
      return;
    }
    onError(null);
    onFileChange(candidate);
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        {/* biome-ignore lint/a11y/useSemanticElements: drop zone wraps a real Browse button */}
        <div
          role="group"
          aria-label={props.groupLabel ?? t("records.transfer.uploadGroup")}
          data-dragging={dragging || undefined}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!disabled) accept(e.dataTransfer.files[0]);
          }}
          className={`flex flex-col items-center gap-3 rounded-md border border-dashed p-8 ${
            dragging ? "border-primary bg-surface-hover" : "border-control-border"
          }`}
        >
          {file ? (
            <div className="flex items-center gap-3 text-sm">
              <span>{file.name}</span>
              <Button
                variant="secondary"
                size="sm"
                isDisabled={disabled}
                aria-label={t("records.transfer.removeFile")}
                onPress={() => {
                  onFileChange(null);
                  onError(null);
                }}
              >
                {t("records.transfer.remove")}
              </Button>
            </div>
          ) : (
            <>
              <p className="text-sm text-text-muted">
                {t(vcf ? "records.transfer.dragDropVcf" : "records.transfer.dragDrop")}
              </p>
              <Button
                variant="secondary"
                isDisabled={disabled}
                onPress={() => input.current?.click()}
              >
                {t("records.transfer.browse")}
              </Button>
            </>
          )}
          <input
            ref={input}
            type="file"
            accept={types.join(",")}
            hidden
            data-testid={props.dependentField ? `csv-input-${props.dependentField}` : "csv-input"}
            onChange={(e) => {
              accept(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {sampleCsvUrl ? (
          <div className="flex gap-6">
            <Link href={sampleCsvUrl} variant="text" download prefetch={false}>
              {t("records.transfer.sampleCsv")}
            </Link>
            {props.sampleXlsxUrl ? (
              <Link href={props.sampleXlsxUrl} variant="text" download prefetch={false}>
                {t("records.transfer.sampleXlsx")}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
      {props.sheets && props.sheets.length > 1 ? (
        <Select
          label={t("records.transfer.sheet")}
          description={t("records.transfer.sheetHint", { count: props.sheets.length })}
          items={props.sheets.map((name, id) => ({ id, name }))}
          selectedKey={props.sheets.indexOf(props.sheet ?? "")}
          isDisabled={disabled}
          onSelectionChange={(key) => {
            const name = props.sheets?.[Number(key)];
            if (name !== undefined) props.onSheetChange?.(name);
          }}
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
      ) : null}
      {ending === "xlsx" || (props.dependentField && !file) ? null : (
        <Select
          label={t("records.transfer.charset")}
          items={CHARSETS}
          selectedKey={charset}
          isDisabled={disabled}
          onSelectionChange={(key) => onCharsetChange(String(key) as Charset)}
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
      )}
      {ending === "xlsx" || ending === "vcf" || (props.dependentField && !file) ? null : (
        <Select
          label={t("records.transfer.delimiter")}
          items={(Object.keys(DELIMITER_KEYS) as (keyof typeof DELIMITER_KEYS)[]).map((id) => ({
            id,
            name: t(DELIMITER_KEYS[id]),
          }))}
          selectedKey={props.delimiter ?? "auto"}
          isDisabled={disabled}
          onSelectionChange={(key) =>
            props.onDelimiterChange?.(String(key) as CsvDelimiter | "auto")
          }
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
      )}
      {!props.dependentField ? (
        <Checkbox label={t("records.transfer.notifyEmail")} laterModule="M10" isSelected={false} />
      ) : null}
    </div>
  );
}
