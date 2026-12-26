import type { CustomizationField } from "@crm/core/customization";
import {
  AlignLeft,
  AtSign,
  Calculator,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  CircleDot,
  FileImage,
  FileUp,
  Hash,
  LayoutGrid,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  MapPin,
  Percent,
  Phone,
  Plus,
  Sigma,
  TextCursorInput,
  Unlink,
  UserRound,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { FIELD_KINDS, type FieldKind, type RelatedModule } from "./field-draft";
import { kindDisabled, type LayoutText } from "./layout-draft";
import type { LayoutDragControls } from "./layout-drag";

const ORDER = [
  ["text", TextCursorInput],
  ["textarea", AlignLeft],
  ["email", AtSign],
  ["phone", Phone],
  ["picklist", List],
  ["multiselectpicklist", ListChecks],
  ["date", CalendarDays],
  ["datetime", CalendarClock],
  ["integer", Hash],
  ["autonumber", ListOrdered],
  ["currency", Wallet],
  ["double", Calculator],
  ["percent", Percent],
  ["bigint", Hash],
  ["boolean", CheckSquare],
  ["website", Link2],
  ["lookup", Link2],
  ["formula", Sigma],
  ["ownerlookup", UserRound],
  ["fileupload", FileUp],
  ["imageupload", FileImage],
  ["rollup", Sigma],
  ["radio", CircleDot],
  ["address", MapPin],
  ["multiselectlookup", Unlink],
  ["subform", LayoutGrid],
] as const;
const tiles = ORDER.filter((tile): tile is typeof tile & readonly [FieldKind, typeof Plus] =>
  (FIELD_KINDS as readonly string[]).includes(tile[0]),
);

const tileStyle =
  "flex min-h-9 min-w-0 items-center gap-2 rounded-md border border-white/15 bg-white/8 px-2 py-1.5 text-left text-xs text-white hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-45";
const groupStyle =
  "flex cursor-pointer list-none items-center justify-between py-2 text-sm font-semibold";
const chevron = <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />;

export function LayoutPalette({
  text,
  module,
  drag,
  active,
  unused,
  retired,
  related,
  errors,
  busy,
  labelOf,
  addField,
  addSection,
  placeUnused,
}: {
  text: LayoutText;
  module: string;
  drag: LayoutDragControls;
  active: readonly CustomizationField[];
  unused: readonly CustomizationField[];
  retired: readonly CustomizationField[];
  related: readonly RelatedModule[];
  errors: Record<string, string[]>;
  busy: boolean;
  labelOf: (field: CustomizationField) => string;
  addField: (kind: FieldKind) => void;
  addSection: () => void;
  placeUnused: (id: string) => void;
}) {
  const t = useUiTranslations();
  const [expanded, setExpanded] = useState(false);
  const unusedGroup = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (![...unused, ...retired].some(({ id }) => errors[id])) return;
    if (unusedGroup.current) unusedGroup.current.open = true;
    setExpanded(true);
  }, [unused, retired, errors]);

  return (
    <aside
      className="flex min-h-0 shrink-0 flex-col bg-overlay text-white data-drop-active:ring-2 data-drop-active:ring-primary data-drop-active:ring-inset min-[1024px]:w-74"
      data-layout-palette
      data-drop-active={drag.landing === "palette" || undefined}
      {...(!busy ? drag.palette : {})}
    >
      <button
        type="button"
        className="flex items-center justify-between px-4 py-2 text-sm font-semibold min-[1024px]:hidden"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {text("palette")}
        <ChevronDown className={expanded ? "size-4 rotate-180" : "size-4"} aria-hidden="true" />
      </button>
      <div
        className={`overflow-y-auto px-3 py-2 max-[1023px]:max-h-[35dvh] ${expanded ? "" : "max-[1023px]:hidden"}`}
      >
        <details open className="group">
          <summary className={groupStyle}>
            {text("newFields")}
            {chevron}
          </summary>
          <div className="grid grid-cols-2 gap-1.5">
            {tiles.map(([kind, Icon]) => {
              const disabled = busy || kindDisabled(kind, module, active, related);
              return (
                <button
                  key={kind}
                  type="button"
                  data-field-kind={kind}
                  disabled={disabled}
                  className={`${tileStyle} cursor-grab ${kind === "multiselectlookup" || kind === "subform" ? "col-span-2" : ""}`}
                  {...(!disabled ? drag.source({ type: "newField", kind }) : {})}
                  onClick={() => addField(kind)}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  {t(`settings.fieldEditor.kinds.${kind}`)}
                </button>
              );
            })}
            <button
              type="button"
              className={`${tileStyle} col-span-2 cursor-grab`}
              disabled={busy}
              {...(!busy ? drag.source({ type: "newSection" }) : {})}
              onClick={addSection}
            >
              <Plus className="size-3.5" aria-hidden="true" /> {text("newSection")}
            </button>
          </div>
        </details>
        <details
          open
          className="group mt-3 border-t border-white/20"
          ref={unusedGroup}
          data-unused-fields
        >
          <summary className={groupStyle}>
            {text("unusedItems")}
            {chevron}
          </summary>
          <div className="grid gap-1.5">
            {!unused.length && !retired.length ? (
              <p className="py-2 text-xs">{text("allPlaced")}</p>
            ) : null}
            {[...unused, ...retired].map((field) => {
              const label = labelOf(field);
              const deleted = field.lifecycle === "retired";
              return (
                <div key={field.id} data-layout-item={field.id}>
                  <button
                    type="button"
                    className={`${tileStyle} w-full cursor-grab justify-between`}
                    aria-label={
                      deleted
                        ? t("settings.fieldEditor.restoreField", { field: label })
                        : text("addField", { name: label })
                    }
                    aria-invalid={Boolean(errors[field.id]) || undefined}
                    disabled={busy}
                    {...(!busy ? drag.source({ type: "field", id: field.id }) : {})}
                    onClick={() => placeUnused(field.id)}
                  >
                    <span>{label || text("fieldLabel")}</span>
                    {deleted ? (
                      <span>{t("settings.fieldEditor.restore")}</span>
                    ) : (
                      <Plus className="size-3.5" aria-hidden="true" />
                    )}
                  </button>
                  {errors[field.id]?.length ? (
                    <p role="alert" className="mt-1 text-xs">
                      {errors[field.id]?.join(" ")}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </details>
      </div>
    </aside>
  );
}
