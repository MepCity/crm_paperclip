"use client";

import type { PathFinder, PathFinderStage } from "@crm/core/path-finder/model";
import type { FieldDefinition } from "@crm/core/records";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { HeaderFilter, PageLinks } from "@/modules/automation-rules/list-parts";
import { PathFinderStatus } from "./path-finder-list";

export type StageFields = Readonly<Record<string, readonly FieldDefinition[]>>;

export function PathFinderOverview({
  orgSlug,
  finder,
  fields,
}: {
  orgSlug: string;
  finder: PathFinder;
  /** Fields of the stages' modules; a module the person cannot see is missing. */
  fields: StageFields;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [stage, setStage] = useState("");
  const shown = finder.stages.filter(({ id }) => !stage || id === stage);
  const fieldOf = (module: string, apiName: string) =>
    fields[module]?.find((field) => field.apiName === apiName);
  const fieldLabel = (module: string, apiName: string) => {
    const field = fieldOf(module, apiName);
    return field ? display.getFieldLabel(module, field) : apiName;
  };
  const valueLabel = (module: string, { field, value }: PathFinderStage["filters"][number]) => {
    const option = fieldOf(module, field)?.picklist?.find(
      ({ storedValue }) => storedValue === value,
    );
    return option ? display.getPicklistOptionLabel(module, field, option) : value;
  };
  const or = ` ${t("modules.pathFinder.or")} `;
  return (
    <section aria-label={finder.name} className="space-y-5 rounded-md bg-surface p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={`/crm/${orgSlug}/settings/commandcenter/path-finder`}
          aria-label={t("common.actions.back")}
        >
          <Icons.arrowLeft aria-hidden className="size-5" />
        </Link>
        <h2 className="text-xl font-semibold text-text">{finder.name}</h2>
        <PathFinderStatus status={finder.status} />
        <div className="grow" />
        <Button
          variant="secondary"
          laterModule="P3"
          unavailableReason={t("modules.pathFinder.configureLater")}
        >
          {t("modules.pathFinder.edit")}
        </Button>
        <MenuTrigger>
          <Button
            variant="ghost"
            size="compact"
            aria-label={t("modules.pathFinder.more", { name: finder.name })}
          >
            <Icons.ellipsis aria-hidden className="size-4" />
          </Button>
          <Menu aria-label={t("modules.pathFinder.more", { name: finder.name })}>
            <MenuItem
              id="delete"
              laterModule="P3"
              unavailableReason={t("modules.pathFinder.configureLater")}
            >
              {t("common.actions.delete")}
            </MenuItem>
          </Menu>
        </MenuTrigger>
      </div>
      <PageLinks
        label={finder.name}
        current="setup"
        pages={[
          { id: "setup", label: t("modules.pathFinder.setup"), href: "?" },
          { id: "reports", label: t("modules.pathFinder.reports") },
        ]}
      />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              <HeaderFilter
                label={t("modules.pathFinder.stage")}
                all={t("modules.pathFinder.allStages")}
                value={stage}
                options={finder.stages.map(({ id, name }) => ({ id, label: name }))}
                onChange={setStage}
              />
            </TableHead>
            <TableHead>{t("modules.pathFinder.listens")}</TableHead>
            <TableHead>{t("modules.pathFinder.module")}</TableHead>
            <TableHead>{t("modules.pathFinder.filters")}</TableHead>
            <TableHead>{t("modules.pathFinder.identifiers")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("modules.pathFinder.noStages")}>
          {shown.flatMap(({ id, name, module, touchpoints, filters, identifiers }) =>
            touchpoints.map((point, place) => (
              <TableRow key={`${id} ${point}`}>
                <TableCell>
                  {place === 0 && (
                    <>
                      <strong>{name}</strong>
                      {touchpoints.length > 1 && (
                        <p className="text-sm text-text-muted">
                          {t("modules.pathFinder.pattern", {
                            pattern: `( ${touchpoints.map((_, index) => index + 1).join(or)} )`,
                          })}
                        </p>
                      )}
                    </>
                  )}
                </TableCell>
                <TableCell>
                  {place > 0 && (
                    <p className="text-sm text-text-muted">{t("modules.pathFinder.or")}</p>
                  )}
                  {t(`modules.pathFinder.touchpoints.${point}`)}
                </TableCell>
                <TableCell>
                  {display.getModulePlural(module)}
                  <p className="text-sm text-text-muted">{t("modules.pathFinder.anyLayout")}</p>
                </TableCell>
                <TableCell>
                  {filters.length === 0
                    ? "—"
                    : filters.map((filter) => (
                        <p key={filter.field}>
                          {t("modules.pathFinder.equals", {
                            field: fieldLabel(module, filter.field),
                            value: valueLabel(module, filter),
                          })}
                        </p>
                      ))}
                </TableCell>
                <TableCell>
                  {identifiers.map((field) => fieldLabel(module, field)).join(", ")}
                </TableCell>
              </TableRow>
            )),
          )}
        </TableBody>
      </Table>
    </section>
  );
}
