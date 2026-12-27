"use client";

import { LIST_STYLES } from "@crm/core/canvas/model";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { LIST_PER_PAGE_OPTIONS, type ListPerPage } from "@/lib/records/list-search-params";
import { designName } from "../names";
import type { ListCanvas } from "./use-list-canvas";
import "./list-presentation.css";

export function CanvasListToolbar({
  active,
  designs,
  moduleLabel,
  onDesign,
  editHref,
  selection,
  pagination,
  criteria,
}: {
  active: NonNullable<ListCanvas["active"]>;
  designs: ListCanvas["designs"];
  moduleLabel: string;
  onDesign: (id: string) => void;
  editHref?: string;
  selection: {
    ids: readonly string[];
    selected: readonly string[];
    onChange: (ids: string[]) => void;
  };
  pagination: { value: ListPerPage; onChange: (value: ListPerPage) => void };
  criteria?: {
    value: string;
    options: readonly { id: string; name: string }[];
    onChange: (id: string) => void;
  };
}) {
  const t = useUiTranslations();
  const table = active.listStyle === "table";
  return (
    <div className="canvas-presentation-toolbar" data-part="canvas-toolbar">
      {!table ? (
        <Checkbox
          label={t("canvas.menu.selectAll")}
          isSelected={
            selection.ids.length > 0 && selection.selected.length === selection.ids.length
          }
          isIndeterminate={
            selection.selected.length > 0 && selection.selected.length < selection.ids.length
          }
          isDisabled={selection.ids.length === 0}
          onChange={(checked) => selection.onChange(checked ? [...selection.ids] : [])}
        />
      ) : null}
      <select
        className="canvas-design-select"
        aria-label={t("canvas.menu.title")}
        value={active.id}
        onChange={(event) => onDesign(event.target.value)}
      >
        {LIST_STYLES.map((style) => {
          const group = designs.filter((design) => design.listStyle === style);
          return group.length > 0 ? (
            <optgroup key={style} label={t(`canvas.styles.${style}`)}>
              {group.map((design) => (
                <option key={design.id} value={design.id}>
                  {moduleLabel} - {designName(t, design)}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
      </select>
      {editHref ? (
        <Link
          href={editHref}
          variant="ghost"
          size="compact"
          prefetch={false}
          aria-label={t("canvas.menu.editDesign")}
        >
          <Icons.fieldEdit aria-hidden className="size-4" />
        </Link>
      ) : null}
      {!table || criteria ? (
        <div className="canvas-presentation-filters">
          {!table ? (
            <label>
              {t("records.chrome.recordsPerPage")}
              <select
                value={pagination.value}
                onChange={(event) => {
                  const option = LIST_PER_PAGE_OPTIONS.find(
                    (item) => String(item) === event.target.value,
                  );
                  if (option !== undefined) pagination.onChange(option);
                }}
              >
                {LIST_PER_PAGE_OPTIONS.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            </label>
          ) : null}
          {criteria ? (
            <label>
              {t("canvas.menu.filterCriteria")}
              <select
                value={criteria.value}
                onChange={(event) => criteria.onChange(event.target.value)}
              >
                <option value="">{t("canvas.menu.allCriteria")}</option>
                {criteria.options.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
