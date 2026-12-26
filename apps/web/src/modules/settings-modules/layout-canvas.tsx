import type { CustomizationField, LayoutDefinition } from "@crm/core/customization";
import { GripVertical, MoreHorizontal, Settings2 } from "lucide-react";
import { Fragment, type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { FIELD_KINDS, kindOf, settingsOf } from "./field-draft";
import { fieldSections } from "./fields-api";
import { typeLabel } from "./fields-model";
import { isCustomField, type LayoutText } from "./layout-draft";
import type { LayoutDragControls } from "./layout-drag";
import {
  type FieldPosition,
  moveFieldInColumn,
  moveFieldToColumn,
  removeSection,
  renameSection,
  reorderSection,
  setSectionColumnCount,
} from "./layouts-api";

type Section = LayoutDefinition["sections"][number];
type ChangeLayout = (transform: (layout: LayoutDefinition) => LayoutDefinition) => void;

const action =
  "block w-full rounded px-2.5 py-1.5 text-left text-sm text-text hover:bg-surface-muted disabled:opacity-40";
const inline =
  "min-w-0 rounded border border-transparent bg-transparent px-1 py-0.5 hover:border-border focus:border-primary focus:outline-none aria-invalid:border-error";

export function LayoutActions({
  label,
  trigger,
  children,
  disabled,
}: {
  label: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverTrigger isOpen={open} onOpenChange={setOpen}>
      <Button variant="ghost" size="sm" aria-label={label} isDisabled={disabled}>
        {trigger}
      </Button>
      <Popover
        title={label}
        hideTitle
        placement="bottom end"
        className="z-50 min-w-48 max-w-72"
        contentClassName="p-1"
      >
        {children(() => setOpen(false))}
      </Popover>
    </PopoverTrigger>
  );
}

function Action({
  children,
  run,
  disabled,
  pressed,
}: {
  children: ReactNode;
  run: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className={action}
      onClick={run}
      disabled={disabled}
      aria-pressed={pressed}
    >
      {children}
    </button>
  );
}

type CanvasProps = {
  text: LayoutText;
  module: string;
  heading: string;
  layout: LayoutDefinition;
  byId: ReadonlyMap<string, CustomizationField>;
  closed: readonly string[];
  drag: LayoutDragControls;
  errors: Record<string, string[]>;
  busy: boolean;
  changeLayout: ChangeLayout;
  labelOf: (field: CustomizationField) => string;
  selectPosition: (position: FieldPosition) => void;
  moveSection: (fieldId: string, sectionId: string) => void;
  renameField: (field: CustomizationField, label: string) => void;
  toggleRequired: (field: CustomizationField) => void;
  editField: (field: CustomizationField) => void;
  removeField: (field: CustomizationField) => void;
  focusItem: (id: string, select?: boolean, control?: string) => void;
};

export const sectionClosed = (section: Section, closed: readonly string[]) => {
  const ids = section.columns.flat();
  return ids.length > 0 && ids.every((id) => closed.includes(id));
};

export function LayoutCanvas(props: CanvasProps) {
  const { text, heading, layout, closed, drag, busy } = props;
  const sections = layout.sections.filter((section) => !sectionClosed(section, closed));
  const draggingSections =
    drag.dragging?.type === "section" || drag.dragging?.type === "newSection";
  const gap = (index: number) => (
    <div
      data-section-drop={index}
      className={`relative h-3 rounded-sm before:absolute before:inset-x-0 before:top-1/2 before:h-0.5 data-drop-active:before:bg-primary ${draggingSections ? "h-6" : ""}`}
      {...(!busy ? drag.target(`section:${index}`, { type: "section", index }) : {})}
    />
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Pointer scrolling during drag supplements native keyboard actions.
    <div
      ref={drag.scroll}
      onDragOver={drag.autoScroll}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          drag.stopScroll();
      }}
      className="min-h-0 min-w-0 flex-1 overflow-auto bg-surface-muted"
    >
      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-8 sm:py-7">
        <h2 className="mb-2 text-xl font-semibold text-text">{heading}</h2>
        {sections.map((section) => (
          <Fragment key={section.id}>
            {gap(layout.sections.indexOf(section))}
            <LayoutSection {...props} section={section} />
          </Fragment>
        ))}
        {gap(layout.sections.length)}
        {!sections.length ? <p className="text-sm text-text-muted">{text("newSection")}</p> : null}
      </main>
    </div>
  );
}

function LayoutSection(props: CanvasProps & { section: Section }) {
  const {
    section,
    module,
    text,
    drag,
    layout,
    closed,
    byId,
    errors,
    busy,
    changeLayout,
    selectPosition,
  } = props;
  const display = useMetadataDisplayAdapter();
  const label = display.getLayoutSectionLabel(module, section.label);
  const sectionError = errors[section.id]?.[0];
  const index = layout.sections.indexOf(section);
  const accepts = fieldSections(layout).some(({ id }) => id === section.id);
  return (
    <section
      data-section={section.id}
      data-layout-item={section.id}
      className="rounded-lg border border-dashed border-border bg-surface p-3 sm:p-4"
    >
      <div className="mb-2 flex items-start gap-1">
        <button
          type="button"
          className="cursor-grab rounded p-1.5 text-text-muted hover:bg-surface-muted disabled:opacity-40"
          data-section-handle
          aria-label={text("dragSection", { name: label })}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          disabled={busy}
          {...(!busy ? drag.source({ type: "section", id: section.id }) : {})}
          onKeyDown={(event) => {
            if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            changeLayout((current) =>
              reorderSection(current, index, index + (event.key === "ArrowUp" ? -1 : 1)),
            );
            props.focusItem(section.id, false, "[data-section-handle]");
          }}
        >
          <GripVertical className="size-4" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <input
            data-layout-focus
            type="text"
            aria-label={text("sectionNameOf", { name: label })}
            placeholder={text("sectionName")}
            aria-invalid={Boolean(sectionError) || undefined}
            value={label}
            disabled={busy}
            onChange={(event) =>
              changeLayout((current) => renameSection(current, section.id, event.target.value))
            }
            className={`${inline} w-full font-semibold text-text`}
          />
          {sectionError ? (
            <p role="alert" className="mt-1 text-xs text-error">
              {sectionError}
            </p>
          ) : null}
        </div>
        <LayoutActions
          label={text("sectionActions", { name: label })}
          disabled={busy}
          trigger={<Settings2 className="size-4" aria-hidden="true" />}
        >
          {(close) => (
            <>
              {([1, 2] as const).map((count) => (
                <Action
                  key={count}
                  pressed={section.columnCount === count}
                  run={() => {
                    changeLayout((current) => setSectionColumnCount(current, section.id, count));
                    close();
                  }}
                >
                  {text(count === 1 ? "setOne" : "setTwo", { name: label })}
                </Action>
              ))}
              <Action
                disabled={index === 0}
                run={() => {
                  changeLayout((current) => reorderSection(current, index, index - 1));
                  close();
                }}
              >
                {text("sectionUp", { name: label })}
              </Action>
              <Action
                disabled={index === layout.sections.length - 1}
                run={() => {
                  changeLayout((current) => reorderSection(current, index, index + 1));
                  close();
                }}
              >
                {text("sectionDown", { name: label })}
              </Action>
              {layout.sections.length > 1 ? (
                <Action
                  run={() => {
                    changeLayout((current) => removeSection(current, section.id));
                    close();
                  }}
                >
                  {text("deleteSection", { name: label })}
                </Action>
              ) : null}
            </>
          )}
        </LayoutActions>
      </div>
      <div
        className={`grid gap-3 ${section.columnCount === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}
      >
        {section.columns.map((column, c) => {
          const position = { section: section.id, column: c };
          const visible = column.filter((id) => !closed.includes(id) && byId.has(id));
          const drop =
            !busy && accepts
              ? drag.target(`column:${section.id}:${c}`, { type: "column", position })
              : undefined;
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: Field tiles and their menus provide keyboard placement.
            <div
              key={c === 0 ? "left" : "right"}
              data-column={c}
              className="min-w-0"
              onDragOver={drop?.onDragOver}
              onDragLeave={drop?.onDragLeave}
              onDrop={drop?.onDrop}
              onFocus={() => selectPosition(position)}
            >
              {visible.map((id) => {
                const field = byId.get(id);
                return field ? (
                  <FieldBox key={id} {...props} field={field} column={c} accepts={accepts} />
                ) : null;
              })}
              <div
                data-column-end
                data-drop-active={drop?.["data-drop-active"]}
                className="min-h-4 border-t-2 border-transparent data-drop-active:border-primary"
              >
                {!visible.length && accepts ? (
                  <p className="rounded border border-dashed border-border py-4 text-center text-xs text-text-muted">
                    {text("empty")}
                  </p>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function FieldBox({
  field,
  section,
  column,
  accepts,
  ...props
}: CanvasProps & {
  field: CustomizationField;
  section: Section;
  column: number;
  accepts: boolean;
}) {
  const {
    layout,
    module,
    text,
    busy,
    drag,
    closed,
    errors,
    labelOf,
    changeLayout,
    moveSection,
    renameField,
    toggleRequired,
    editField,
    removeField,
    focusItem,
  } = props;
  const errorId = useId();
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const label = labelOf(field) || text("fieldLabel");
  const kind = kindOf(field);
  const type = (FIELD_KINDS as readonly string[]).includes(kind)
    ? t(`settings.fieldEditor.kinds.${kind}`)
    : copy(typeLabel(field));
  const position = { section: section.id, column, before: field.id };
  const items = section.columns[column] ?? [];
  const index = items.indexOf(field.id);
  const otherColumn = column === 0 ? 1 : 0;
  const choices = fieldSections(layout).filter((item) => !sectionClosed(item, closed));
  const requiredAllowed =
    !field.id.startsWith("system:") &&
    field.views.create &&
    !field.readOnly &&
    settingsOf(kind, field).required;
  const fieldErrors = errors[field.id];
  const move = (indexTo: number) =>
    changeLayout((current) => moveFieldInColumn(current, section.id, column, index, indexTo));
  const cross = () =>
    changeLayout((current) =>
      moveFieldToColumn(current, section.id, column, otherColumn, field.id),
    );
  return (
    <div
      data-field-id={field.id}
      data-layout-item={field.id}
      className="border-t-2 border-transparent pb-0.5 data-drop-active:border-primary"
      {...(!busy ? drag.source({ type: "field", id: field.id }) : {})}
      {...(!busy && accepts ? drag.target(`field:${field.id}`, { type: "column", position }) : {})}
    >
      <div
        className={`flex min-h-12 items-center gap-1.5 rounded-md border bg-surface px-2 py-1 ${fieldErrors ? "border-error" : "border-border"} ${field.required ? "border-l-4 border-l-error" : ""}`}
      >
        <button
          type="button"
          data-field-handle
          data-layout-focus={!isCustomField(field.id) || undefined}
          className="cursor-grab rounded p-0.5 text-text-muted hover:bg-surface-muted"
          aria-label={text("dragField", { name: label })}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
          aria-describedby={fieldErrors ? errorId : undefined}
          disabled={busy}
          onKeyDown={(event) => {
            if (!event.altKey) return;
            if (event.key === "ArrowUp") move(index - 1);
            else if (event.key === "ArrowDown") move(index + 1);
            else if (
              event.key === (column === 0 ? "ArrowRight" : "ArrowLeft") &&
              section.columnCount === 2
            )
              cross();
            else return;
            event.preventDefault();
            focusItem(field.id, false, "[data-field-handle]");
          }}
        >
          <GripVertical className="size-3.5" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          {isCustomField(field.id) ? (
            <input
              data-layout-focus
              type="text"
              maxLength={100}
              className={`${inline} w-full text-sm font-semibold text-text`}
              placeholder={text("fieldLabel")}
              aria-label={text("fieldLabel")}
              aria-invalid={Boolean(fieldErrors) || undefined}
              aria-describedby={fieldErrors ? errorId : undefined}
              value={field.label}
              disabled={busy}
              onChange={(event) => renameField(field, event.target.value)}
            />
          ) : (
            <p className="truncate px-1 text-sm font-semibold text-text">{label}</p>
          )}
          <p className="truncate px-1 text-xs text-text-muted">
            {type}
            {field.required ? <span className="sr-only">{text("required")}</span> : null}
          </p>
        </div>
        <LayoutActions
          label={text("fieldActions", { name: label })}
          disabled={busy}
          trigger={<MoreHorizontal aria-hidden="true" className="size-4" />}
        >
          {(close) => (
            <>
              {requiredAllowed ? (
                <Action
                  run={() => {
                    close();
                    toggleRequired(field);
                  }}
                >
                  {text(field.required ? "markOptional" : "markRequired")}
                </Action>
              ) : null}
              <Action
                run={() => {
                  close();
                  editField(field);
                }}
              >
                {text("editProperties")}
              </Action>
              <Action
                run={() => {
                  close();
                  removeField(field);
                }}
              >
                {text("removeField")}
              </Action>
              <div className="my-1 border-t border-border pt-1">
                <label className="block px-2 text-xs text-text-muted">
                  {text("moveToSection")}
                  <select
                    aria-label={text("toSection", { name: label })}
                    value={section.id}
                    className="my-1 w-full rounded border border-border bg-surface px-1 py-1 text-sm text-text"
                    onChange={(event) => {
                      moveSection(field.id, event.target.value);
                      close();
                      focusItem(field.id, false, "[data-field-handle]");
                    }}
                  >
                    {[
                      ...layout.sections.filter((item) => item.id === section.id && !accepts),
                      ...choices,
                    ].map((item) => (
                      <option key={item.id} value={item.id}>
                        {display.getLayoutSectionLabel(module, item.label)}
                      </option>
                    ))}
                  </select>
                </label>
                <Action
                  disabled={index === 0}
                  run={() => {
                    move(index - 1);
                    close();
                  }}
                >
                  {text("fieldUp", { name: label })}
                </Action>
                <Action
                  disabled={index === items.length - 1}
                  run={() => {
                    move(index + 1);
                    close();
                  }}
                >
                  {text("fieldDown", { name: label })}
                </Action>
                {section.columnCount === 2 ? (
                  <Action
                    run={() => {
                      cross();
                      close();
                      focusItem(field.id, false, "[data-field-handle]");
                    }}
                  >
                    {text("toColumn", { name: label, number: otherColumn + 1 })}
                  </Action>
                ) : null}
              </div>
            </>
          )}
        </LayoutActions>
      </div>
      {fieldErrors?.length ? (
        <div id={errorId} role="alert" className="px-1 py-0.5 text-xs text-error">
          {fieldErrors.join(" ")}
        </div>
      ) : null}
    </div>
  );
}
