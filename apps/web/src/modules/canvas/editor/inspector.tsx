"use client";

import {
  CANVAS_ICONS,
  CANVAS_LIMITS,
  type CanvasIcon,
  type CanvasPage,
  type CanvasPart,
  type CanvasStyle,
  type CanvasText,
  type EditorPart,
  FIELD_STATES,
  isFormCanvas,
  type ListStyle,
  type PartOf,
} from "@crm/core/canvas/model";
import { LABEL_SHEETS } from "@crm/core/canvas/print";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  type Bold,
  Italic,
  Strikethrough,
  TriangleAlert,
  Underline,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { ComponentForm } from "@/modules/home/component-form";
import type { ModuleFacts } from "../module-facts";
import type { ContrastProblem } from "./contrast-check";
import { Check, ColourBox, Group, NumberBox, Pick, Segments, TextBox } from "./controls";
import { partLabel } from "./labels";
import type { EditorStore } from "./store";

const WIDTH_UNITS = ["%", "px"] as const;

type Spot = "style" | "labelStyle" | "valueStyle" | "titleStyle";

export function Inspector({
  store,
  part,
  facts,
  listStyle,
  problems,
  elementProperties,
}: {
  store: EditorStore;
  part: EditorPart | undefined;
  facts: ModuleFacts;
  listStyle: ListStyle | null;
  problems: readonly ContrastProblem[];
  /** The settings of a part that only an interface component has. */
  elementProperties?: (part: PartOf<"element">) => ReactNode;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [tab, setTab] = useState<"properties" | "style">("properties");
  if (!part) return <PageInspector store={store} listStyle={listStyle} />;
  if (part.type === "sealed")
    return (
      <div className="ce-inspector">
        <h2>{t("canvas.parts.sealed")}</h2>
        <p className="ce-hint">{t("canvas.editor.sealedHint")}</p>
      </div>
    );
  return (
    <div className="ce-inspector">
      <h2>{partLabel(part, facts, t, language)}</h2>
      <Problems problems={problems.filter((problem) => problem.id === part.id)} />
      <div className="ce-tabs" role="tablist" aria-label={t("canvas.editor.inspector")}>
        {(["properties", "style"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {t(`canvas.editor.${id}`)}
          </button>
        ))}
      </div>
      {tab === "properties" ? (
        <Properties
          key={part.id}
          store={store}
          part={part}
          facts={facts}
          listStyle={listStyle}
          elementProperties={elementProperties}
        />
      ) : (
        <Styles key={part.id} store={store} part={part} />
      )}
    </div>
  );
}

function Problems({ problems }: { problems: readonly ContrastProblem[] }) {
  const t = useUiTranslations();
  return problems.map((problem) => (
    <p key={problem.spot} className="ce-warning" role="status">
      <TriangleAlert aria-hidden width={15} height={15} />
      {t("canvas.contrast.weak", {
        spot: t(`canvas.contrast.${problem.spot}`),
        ratio: String(problem.ratio),
      })}
    </p>
  ));
}

export function BothTexts({
  label,
  value,
  long,
  optional,
  onChange,
}: {
  label: string;
  value: CanvasText | undefined;
  long?: boolean;
  optional?: boolean;
  onChange: (value: CanvasText | undefined) => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const other = language === "tr" ? "en" : "tr";
  const write = (next: CanvasText) => {
    const clean: CanvasText = { text: next.text };
    if (next.tr) clean.tr = next.tr;
    if (next.en) clean.en = next.en;
    onChange(optional && !clean.text && !clean.tr && !clean.en ? undefined : clean);
  };
  const own = value?.[language] || value?.text || "";
  return (
    <>
      <TextBox
        label={label}
        value={own}
        long={long}
        maxLength={CANVAS_LIMITS.text}
        // The plain text is what a language without a text of its own shows.
        onChange={(text) =>
          write({ ...value, text, ...(value?.[language] ? { [language]: text } : {}) })
        }
      />
      <TextBox
        label={t(other === "en" ? "canvas.editor.inEnglish" : "canvas.editor.inTurkish", {
          name: label,
        })}
        value={value?.[other] ?? ""}
        long={long}
        maxLength={CANVAS_LIMITS.text}
        placeholder={own}
        onChange={(text) =>
          write({
            ...value,
            text: value?.text ?? "",
            // Now that the other language differs, this one has to be named as well.
            ...(own ? { [language]: own } : {}),
            [other]: text,
          })
        }
      />
    </>
  );
}

function Properties({
  store,
  part,
  facts,
  listStyle,
  elementProperties,
}: {
  store: EditorStore;
  part: CanvasPart;
  facts: ModuleFacts;
  listStyle: ListStyle | null;
  elementProperties?: (part: PartOf<"element">) => ReactNode;
}) {
  const t = useUiTranslations();
  const [editingHome, setEditingHome] = useState(false);
  const patch = (changes: Readonly<Record<string, unknown>>, key?: string) =>
    store.patch(part.id, changes, key);
  const gap = (value: number | undefined) => (
    <NumberBox
      label={t("canvas.props.gap")}
      value={value}
      min={0}
      max={80}
      onChange={(next) => patch({ gap: next ?? 0 }, "gap")}
    />
  );
  const icons = (value: CanvasIcon | undefined, optional: boolean) => (
    <Pick
      label={t("canvas.props.icon")}
      value={value ?? ""}
      options={[
        ...(optional ? [{ id: "" as const, label: t("canvas.style.none") }] : []),
        ...CANVAS_ICONS.map((id) => ({ id, label: t(`canvas.icons.${id}`) })),
      ]}
      onChange={(next) => patch({ icon: next || undefined })}
    />
  );
  const choices = <T extends string>(space: string, ids: readonly T[]) =>
    ids.map((id) => ({ id, label: t(`canvas.${space}.${id}` as MessageKey) }));
  return (
    <div className="ce-fields">
      {part.type === "element" ? elementProperties?.(part) : null}
      {"title" in part || part.type === "section" || part.type === "column" ? (
        <BothTexts
          label={t("canvas.props.title")}
          value={part.title}
          optional={part.type !== "tab"}
          onChange={(title) => patch({ title }, "title")}
        />
      ) : null}
      {part.type === "section" ? (
        <>
          <Check
            label={t("canvas.props.collapsible")}
            checked={part.collapsible === true}
            onChange={(on) => patch({ collapsible: on || undefined })}
          />
          {gap(part.gap ?? 8)}
        </>
      ) : null}
      {part.type === "box" ? (
        <>
          <Pick
            label={t("canvas.props.direction")}
            value={part.direction}
            options={choices("directions", ["row", "column"])}
            onChange={(direction) => patch({ direction })}
          />
          {gap(part.gap)}
          <Pick
            label={t("canvas.props.align")}
            value={part.align}
            options={choices("aligns", ["start", "center", "end", "stretch"])}
            onChange={(align) => patch({ align })}
          />
          <Pick
            label={t("canvas.props.justify")}
            value={part.justify}
            options={choices("aligns", ["start", "center", "end", "between"])}
            onChange={(justify) => patch({ justify })}
          />
          {part.direction === "row" ? (
            <Check
              label={t("canvas.props.wrap")}
              checked={part.wrap}
              onChange={(wrap) => patch({ wrap })}
            />
          ) : null}
        </>
      ) : null}
      {part.type === "grid" || part.type === "table" ? (
        <>
          <NumberBox
            label={t("canvas.props.columns")}
            value={part.columns}
            min={1}
            max={6}
            onChange={(columns) => patch({ columns: columns ?? 1 }, "columns")}
          />
          {part.type === "grid" ? gap(part.gap) : null}
        </>
      ) : null}
      {part.type === "column" ? (
        <Check
          label={t("canvas.props.sticky")}
          checked={part.sticky === true}
          onChange={(on) => patch({ sticky: on || undefined })}
        />
      ) : null}
      {part.type === "field" ? (
        <>
          <Pick
            label={t("canvas.props.field")}
            value={part.field}
            options={[
              ...(facts.fields.some((field) => field.apiName === part.field)
                ? []
                : [{ id: part.field, label: t("canvas.editor.goneField") }]),
              ...facts.fields.map((field) => ({ id: field.apiName, label: field.label })),
            ]}
            onChange={(field) => patch({ field })}
          />
          <Pick
            label={t("canvas.props.label")}
            value={part.label}
            options={choices("labels", ["left", "top", "right", "bottom", "none"])}
            onChange={(label) => patch({ label })}
          />
          <BothTexts
            label={t("canvas.props.caption")}
            value={part.caption}
            optional
            onChange={(caption) => patch({ caption }, "caption")}
          />
          {icons(part.icon, true)}
        </>
      ) : null}
      {part.type === "text" ? (
        <BothTexts
          label={t("canvas.props.text")}
          value={part.content}
          long
          onChange={(content) => patch({ content: content ?? { text: "" } }, "content")}
        />
      ) : null}
      {part.type === "icon" ? icons(part.icon, false) : null}
      {part.type === "image" ? (
        <>
          {store.kind.kind === "home" ? (
            <>
              <TextBox
                label={t("canvas.home.imageUrl")}
                value={part.source ?? ""}
                maxLength={2000}
                onChange={(source) => patch({ source: source || undefined }, "source")}
              />
              <BothTexts
                label={t("canvas.home.imageAlt")}
                value={part.alt}
                optional
                onChange={(alt) => patch({ alt }, "alt")}
              />
            </>
          ) : (
            <Pick
              label={t("canvas.props.image")}
              value={part.image}
              options={choices("images", ["record", "owner"])}
              onChange={(image) => patch({ image })}
            />
          )}
          <Check
            label={t("canvas.props.round")}
            checked={part.round}
            onChange={(round) => patch({ round })}
          />
        </>
      ) : null}
      {part.type === "icon" || part.type === "image" ? (
        <NumberBox
          label={t("canvas.props.size")}
          value={part.size}
          min={part.type === "icon" ? 8 : 16}
          max={part.type === "icon" ? 96 : 240}
          onChange={(size) => size && patch({ size }, "size")}
        />
      ) : null}
      {part.type === "line" ? (
        <>
          <Pick
            label={t("canvas.props.direction")}
            value={part.direction}
            options={choices("directions", ["horizontal", "vertical"])}
            onChange={(direction) => patch({ direction })}
          />
          <NumberBox
            label={t("canvas.props.thickness")}
            value={part.thickness}
            min={1}
            max={12}
            onChange={(thickness) => thickness && patch({ thickness }, "thickness")}
          />
        </>
      ) : null}
      {part.type === "button" ? (
        <>
          {store.kind.kind === "home" ? (
            <TextBox
              label={t("canvas.home.buttonUrl")}
              value={part.href ?? ""}
              maxLength={2000}
              onChange={(href) => patch({ href: href || undefined }, "href")}
            />
          ) : (
            <Pick
              label={t("canvas.props.action")}
              value={part.action}
              options={[
                ...(facts.actions.some((action) => action.id === part.action)
                  ? []
                  : [{ id: part.action, label: t("canvas.editor.goneButton") }]),
                ...facts.actions,
              ]}
              onChange={(action) => patch({ action })}
            />
          )}
          <BothTexts
            label={t("canvas.props.caption")}
            value={part.caption}
            optional
            onChange={(caption) => patch({ caption }, "caption")}
          />
          <Pick
            label={t("canvas.props.look")}
            value={part.look}
            options={choices("looks", ["primary", "secondary", "link"])}
            onChange={(look) => patch({ look })}
          />
          {icons(part.icon, true)}
          {store.kind.kind !== "home" && <p className="ce-hint">{t("canvas.editor.buttonHint")}</p>}
        </>
      ) : null}
      {part.type === "related" ? (
        <Pick
          label={t("canvas.parts.related")}
          value={part.list}
          options={[
            ...(facts.lists.some((list) => list.id === part.list)
              ? []
              : [{ id: part.list, label: t("canvas.editor.goneList") }]),
            ...facts.lists,
          ]}
          onChange={(list) => patch({ list })}
        />
      ) : null}
      {part.type === "homeComponent" && (
        <>
          <Button size="sm" variant="secondary" onPress={() => setEditingHome(true)}>
            {t("homePages.editComponent")}
          </Button>
          {editingHome && (
            <ComponentForm
              component={part.component}
              onClose={() => setEditingHome(false)}
              onApply={(component) => {
                patch({ component });
                setEditingHome(false);
              }}
            />
          )}
        </>
      )}
      <Group title={t("canvas.props.more")}>
        <TextBox
          label={t("canvas.props.name")}
          value={part.name ?? ""}
          maxLength={60}
          onChange={(name) => patch({ name: name.trim() ? name : undefined }, "name")}
        />
        {(part.type === "tab" && listStyle === null) || store.kind.kind === "component" ? null : (
          <Check
            label={t("canvas.props.hidden")}
            checked={part.hidden === true}
            onChange={(on) => patch({ hidden: on || undefined })}
          />
        )}
        {part.hidden ? <p className="ce-hint">{t("canvas.editor.hiddenHint")}</p> : null}
      </Group>
    </div>
  );
}

const SPOTS: Partial<Record<EditorPart["type"], readonly Spot[]>> = {
  field: ["style", "labelStyle", "valueStyle"],
  section: ["style", "titleStyle"],
  column: ["style", "titleStyle"],
};

function Styles({ store, part }: { store: EditorStore; part: CanvasPart }) {
  const t = useUiTranslations();
  const spots = SPOTS[part.type] ?? (["style"] as const);
  const [spot, setSpot] = useState<Spot>(part.type === "field" ? "valueStyle" : "style");
  const [state, setState] = useState<(typeof FIELD_STATES)[number]>("normal");
  const stateStyle =
    isFormCanvas(store.kind.kind) && part.type === "field" && spot === "valueStyle";
  const style = stateStyle
    ? (part.states?.[state] ?? {})
    : ((part as Partial<Record<Spot, CanvasStyle>>)[spot] ?? {});
  return (
    <div className="ce-fields">
      {spots.length > 1 ? (
        <Pick
          label={t("canvas.style.of")}
          value={spot}
          options={spots.map((id) => ({ id, label: t(`canvas.spots.${id}`) }))}
          onChange={setSpot}
        />
      ) : null}
      {stateStyle ? (
        <Pick
          label={t("canvas.form.state")}
          value={state}
          options={FIELD_STATES.map((id) => ({ id, label: t(`canvas.form.states.${id}`) }))}
          onChange={setState}
        />
      ) : null}
      <StyleEditor
        style={style}
        size={spot === "style"}
        onChange={(next, key) => {
          if (stateStyle) {
            const states = { ...part.states, [state]: next };
            if (!next) delete states[state];
            store.patch(part.id, { states }, key && `${state}.${key}`);
          } else store.patch(part.id, { [spot]: next }, key && `${spot}.${key}`);
        }}
      />
    </div>
  );
}

/** Every style there is. The list is closed: there is no box for style text or an address. */
export function StyleEditor({
  style,
  size,
  onChange,
}: {
  style: CanvasStyle;
  /** Whether width, height and margin make sense here. */
  size: boolean;
  onChange: (style: CanvasStyle | undefined, key?: string) => void;
}) {
  const t = useUiTranslations();
  const set = (changes: Partial<Record<keyof CanvasStyle, unknown>>, key?: string) => {
    const next = Object.fromEntries(
      Object.entries({ ...style, ...changes }).filter(([, value]) => value !== undefined),
    ) as CanvasStyle;
    onChange(Object.keys(next).length ? next : undefined, key);
  };
  const { border, gradient } = style;
  const words = <T extends string>(space: string, ids: readonly T[]) =>
    ids.map((id) => ({ id, label: t(`canvas.${space}.${id}` as MessageKey) }));
  const flag = (key: "italic" | "underline" | "strike", label: string, Icon: typeof Bold) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={style[key] === true}
      onClick={() => set({ [key]: style[key] ? undefined : true })}
    >
      <Icon aria-hidden width={15} height={15} />
    </button>
  );
  return (
    <>
      <Group title={t("canvas.style.text")}>
        <NumberBox
          label={t("canvas.style.fontSize")}
          value={style.fontSize}
          min={8}
          max={72}
          onChange={(fontSize) => set({ fontSize }, "fontSize")}
        />
        <Pick
          label={t("canvas.style.weight")}
          value={style.weight ? (`w${style.weight}` as const) : "auto"}
          options={words("weights", ["auto", "w400", "w500", "w600", "w700"])}
          onChange={(weight) =>
            set({ weight: weight === "auto" ? undefined : Number(weight.slice(1)) })
          }
        />
        <fieldset className="ce-segments">
          <legend>{t("canvas.style.look")}</legend>
          <div>
            {flag("italic", t("canvas.style.italic"), Italic)}
            {flag("underline", t("canvas.style.underline"), Underline)}
            {flag("strike", t("canvas.style.strike"), Strikethrough)}
          </div>
        </fieldset>
        <Segments
          label={t("canvas.style.align")}
          value={style.align}
          options={[
            {
              id: "left",
              label: t("canvas.aligns.left"),
              icon: <AlignLeft aria-hidden width={15} height={15} />,
            },
            {
              id: "center",
              label: t("canvas.aligns.center"),
              icon: <AlignCenter aria-hidden width={15} height={15} />,
            },
            {
              id: "right",
              label: t("canvas.aligns.right"),
              icon: <AlignRight aria-hidden width={15} height={15} />,
            },
          ]}
          onChange={(align) => set({ align })}
        />
        <Pick
          label={t("canvas.style.letterCase")}
          value={style.letterCase ?? "none"}
          options={words("cases", ["none", "upper", "lower"])}
          onChange={(letterCase) =>
            set({ letterCase: letterCase === "none" ? undefined : letterCase })
          }
        />
        <NumberBox
          label={t("canvas.style.lineHeight")}
          value={style.lineHeight}
          min={1}
          max={3}
          step={0.1}
          onChange={(lineHeight) => set({ lineHeight }, "lineHeight")}
        />
        <ColourBox
          label={t("canvas.style.color")}
          value={style.color}
          onChange={(color) => set({ color }, "color")}
        />
      </Group>
      <Group title={t("canvas.style.fill")}>
        <ColourBox
          label={t("canvas.style.background")}
          value={style.background}
          onChange={(background) => set({ background }, "background")}
        />
        <Check
          label={t("canvas.style.gradient")}
          checked={gradient !== undefined}
          onChange={(on) =>
            set({
              gradient: on
                ? { from: style.background ?? "#5464f2", to: "#312e81", angle: 120 }
                : undefined,
            })
          }
        />
        {gradient ? (
          <>
            <ColourBox
              label={t("canvas.style.from")}
              value={gradient.from}
              onChange={(from) => from && set({ gradient: { ...gradient, from } }, "from")}
            />
            <ColourBox
              label={t("canvas.style.to")}
              value={gradient.to}
              onChange={(to) => to && set({ gradient: { ...gradient, to } }, "to")}
            />
            <NumberBox
              label={t("canvas.style.angle")}
              value={gradient.angle}
              min={0}
              max={360}
              onChange={(angle) => set({ gradient: { ...gradient, angle: angle ?? 0 } }, "angle")}
            />
          </>
        ) : null}
      </Group>
      <Group title={t("canvas.style.border")}>
        <Pick
          label={t("canvas.style.side")}
          value={border?.side ?? "none"}
          options={words("sides", ["none", "all", "top", "right", "bottom", "left"])}
          onChange={(side) =>
            set({
              border:
                side === "none"
                  ? undefined
                  : { width: 1, line: "solid", color: "#d9deea", ...border, side },
            })
          }
        />
        {border ? (
          <>
            <NumberBox
              label={t("canvas.style.borderWidth")}
              value={border.width}
              min={1}
              max={12}
              onChange={(width) => width && set({ border: { ...border, width } }, "borderWidth")}
            />
            <Pick
              label={t("canvas.style.line")}
              value={border.line}
              options={words("lines", ["solid", "dashed", "dotted"])}
              onChange={(line) => set({ border: { ...border, line } })}
            />
            <ColourBox
              label={t("canvas.style.borderColor")}
              value={border.color}
              onChange={(color) => color && set({ border: { ...border, color } }, "borderColor")}
            />
          </>
        ) : null}
        <NumberBox
          label={t("canvas.style.radius")}
          value={style.radius}
          min={0}
          max={100}
          onChange={(radius) => set({ radius }, "radius")}
        />
        <Pick
          label={t("canvas.style.shadow")}
          value={style.shadow ?? "none"}
          options={words("shadows", ["none", "small", "medium", "large"])}
          onChange={(shadow) => set({ shadow: shadow === "none" ? undefined : shadow })}
        />
      </Group>
      <Group title={t("canvas.style.space")}>
        <Edges
          label={t("canvas.style.padding")}
          value={style.padding}
          onChange={(padding) => set({ padding }, "padding")}
        />
        {size ? (
          <>
            <Edges
              label={t("canvas.style.margin")}
              value={style.margin}
              onChange={(margin) => set({ margin }, "margin")}
            />
            <NumberBox
              label={t("canvas.style.width")}
              value={style.width?.value}
              min={5}
              max={style.width?.unit === "px" ? 2000 : 100}
              onChange={(value) =>
                set(
                  { width: value ? { value, unit: style.width?.unit ?? "%" } : undefined },
                  "width",
                )
              }
            />
            {style.width ? (
              <Pick
                label={t("canvas.style.unit")}
                value={style.width.unit}
                options={WIDTH_UNITS.map((unit) => ({ id: unit, label: unit }))}
                onChange={(unit) => set({ width: { value: unit === "%" ? 50 : 240, unit } })}
              />
            ) : null}
            <NumberBox
              label={t("canvas.style.minHeight")}
              value={style.minHeight}
              min={0}
              max={2000}
              onChange={(minHeight) => set({ minHeight }, "minHeight")}
            />
          </>
        ) : null}
      </Group>
    </>
  );
}

function Edges({
  label,
  value,
  onChange,
}: {
  label: string;
  value: CanvasStyle["padding"];
  onChange: (value: CanvasStyle["padding"]) => void;
}) {
  const t = useUiTranslations();
  const sides = ["top", "right", "bottom", "left"] as const;
  return (
    <fieldset className="ce-edges">
      <legend>{label}</legend>
      <div>
        {sides.map((side, index) => (
          <NumberBox
            key={side}
            hideLabel
            label={`${label}: ${t(`canvas.sides.${side}`)}`}
            placeholder={t(`canvas.sides.${side}`)}
            value={value?.[index]}
            min={0}
            max={120}
            onChange={(next) => {
              const all = [...(value ?? [0, 0, 0, 0])] as [number, number, number, number];
              all[index] = next ?? 0;
              onChange(all.some(Boolean) || value ? all : undefined);
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}

function PageInspector({ store, listStyle }: { store: EditorStore; listStyle: ListStyle | null }) {
  const t = useUiTranslations();
  const { page } = store.get();
  return (
    <div className="ce-inspector">
      <h2>{t(listStyle ? "canvas.editor.rowSettings" : "canvas.editor.pageSettings")}</h2>
      <p className="ce-hint">{t("canvas.editor.pageHint")}</p>
      <div className="ce-fields">
        {page.print ? <PrintProperties store={store} settings={page.print} /> : null}
        <Group title={t("canvas.props.layout")}>
          <NumberBox
            label={t("canvas.props.gap")}
            value={page.gap}
            min={0}
            max={80}
            onChange={(gap) => store.patchPage({ gap: gap ?? 0 }, "gap")}
          />
          {listStyle === "tile" ? (
            <NumberBox
              label={t("canvas.props.tileWidth")}
              value={page.tileWidth ?? 300}
              min={160}
              max={800}
              onChange={(tileWidth) =>
                store.patchPage({ tileWidth: tileWidth ?? 300 }, "tileWidth")
              }
            />
          ) : null}
          {listStyle || page.print ? null : (
            <NumberBox
              label={t("canvas.props.maxWidth")}
              value={page.maxWidth ?? undefined}
              min={240}
              max={2400}
              placeholder={t("canvas.props.fullWidth")}
              onChange={(maxWidth) => store.patchPage({ maxWidth: maxWidth ?? null }, "maxWidth")}
            />
          )}
        </Group>
        {listStyle ? (
          <Group title={t("canvas.props.hover")}>
            <ColourBox
              label={t("canvas.style.background")}
              value={page.hover?.background}
              onChange={(background) =>
                store.patchPage({ hover: { ...page.hover, background } }, "hoverBackground")
              }
            />
            {listStyle === "table" ? null : (
              <ColourBox
                label={t("canvas.style.borderColor")}
                value={page.hover?.border}
                onChange={(border) =>
                  store.patchPage({ hover: { ...page.hover, border } }, "hoverBorder")
                }
              />
            )}
          </Group>
        ) : null}
        <StyleEditor
          style={page.style ?? {}}
          size={false}
          onChange={(style, key) => store.patchPage({ style }, key)}
        />
      </div>
    </div>
  );
}

function PrintProperties({
  store,
  settings,
}: {
  store: EditorStore;
  settings: NonNullable<CanvasPage["print"]>;
}) {
  const t = useUiTranslations();
  const [allSides, setAllSides] = useState(false);
  const labels = settings.paper !== "letter" && settings.paper !== "a4";
  const update = (patch: Partial<typeof settings>) =>
    store.patchPage({ print: { ...settings, ...patch } });
  return (
    <Group title={t("canvas.print.paperSettings")}>
      <Pick
        label={t("canvas.print.paper")}
        value={settings.paper}
        options={(["a4", "letter", ...LABEL_SHEETS] as const).map((id) => ({
          id,
          label: t(`canvas.print.papers.${id}`),
        }))}
        onChange={(paper) =>
          update({
            paper,
            mode:
              (paper === "a4" || paper === "letter") && settings.mode === "grid"
                ? "page"
                : settings.mode,
            ...(paper === "letter-30" ? { margins: [12, 8, 12, 8] } : {}),
          })
        }
      />
      <Pick
        label={t("canvas.print.orientation")}
        value={settings.orientation}
        options={(["portrait", "landscape"] as const).map((id) => ({
          id,
          label: t(`canvas.print.orientations.${id}`),
        }))}
        onChange={(orientation) => update({ orientation })}
      />
      <Group title={t("canvas.print.margins")}>
        <Check
          label={t("canvas.print.allSides")}
          checked={allSides}
          onChange={(checked) => {
            setAllSides(checked);
            if (checked) {
              const [top] = settings.margins;
              update({ margins: [top, top, top, top] });
            }
          }}
        />
        {(["top", "right", "bottom", "left"] as const).map((side, index) => (
          <NumberBox
            key={side}
            label={t(`canvas.sides.${side}`)}
            value={settings.margins[index]}
            min={0}
            max={50}
            onChange={(next) => {
              const value = next ?? 0;
              const margins = [...settings.margins] as typeof settings.margins;
              if (allSides) margins.fill(value);
              else margins[index] = value;
              update({ margins });
            }}
          />
        ))}
      </Group>
      <Pick
        label={t("canvas.print.records")}
        value={settings.mode}
        options={(["page", "list", ...(labels ? ["grid" as const] : [])] as const).map((id) => ({
          id,
          label: t(`canvas.print.modes.${id}`),
        }))}
        onChange={(mode) => update({ mode })}
      />
      <Check
        label={t("canvas.print.center")}
        checked={settings.center}
        onChange={(center) => update({ center })}
      />
      {settings.mode === "grid" ? (
        <Check
          label={t("canvas.print.autoWidth")}
          checked={settings.autoWidth}
          onChange={(autoWidth) => update({ autoWidth })}
        />
      ) : null}
      {settings.mode !== "page" ? (
        <Check
          label={t("canvas.print.cuttingLines")}
          checked={settings.cuttingLines}
          onChange={(cuttingLines) => update({ cuttingLines })}
        />
      ) : null}
    </Group>
  );
}
