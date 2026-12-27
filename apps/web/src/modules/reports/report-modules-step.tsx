"use client";

import type { ReportRelation } from "@crm/core/definitions";
import { relationKey } from "@crm/core/definitions/report-relations";
import { type ReactNode, type Ref, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { ReportDraftState } from "./report-draft";

type Side = "parent" | "child";
const look = {
  primary: { border: "border-accent-amber", dot: "bg-accent-amber" },
  parent: { border: "border-success", dot: "bg-success" },
  child: { border: "border-accent-blue", dot: "bg-accent-blue" },
} as const;

function Box({
  tone,
  name,
  children,
  action,
  ref,
}: {
  tone: keyof typeof look;
  name: string;
  children: ReactNode;
  action?: ReactNode;
  ref: Ref<HTMLElement>;
}) {
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={name}
      className={`group w-80 max-w-full rounded-md border bg-surface outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${look[tone].border}`}
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        <h3 className="flex min-w-0 items-center gap-2 font-semibold">
          <span className={`size-2.5 shrink-0 rounded-full ${look[tone].dot}`} aria-hidden />
          <span className="truncate">{name}</span>
        </h3>
        {action}
      </header>
      <div className="space-y-3 px-4 py-3">{children}</div>
    </section>
  );
}
const Arrow = () => (
  <span aria-hidden className="mx-10 block h-6 w-px bg-border">
    <Icons.chevronDown className="relative top-3 -left-2 size-4 text-text-muted" />
  </span>
);

/** The modules of the report as a picture: what it belongs to above it, what belongs to it below. */
export function ReportModulesStep({ state }: { state: ReportDraftState }) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  /** The side a module is being chosen for. */
  const [choosing, setChoosing] = useState<{ side: Side; from: string } | null>(null);
  /** The relation whose kind is being chosen. */
  const [asking, setAsking] = useState<string | null>(null);
  /** The box that takes the focus next: the button that was pressed is gone by then. */
  const next = useRef<string | null>(null);
  const place = (key: string) => (box: HTMLElement | null) => {
    if (!box || next.current !== key) return;
    next.current = null;
    box.focus();
  };
  const goTo = (key: string) => {
    next.current = key;
  };
  const primary = display.getModulePlural(state.module);
  const { related } = state.draft;
  const onSide = (side: Side, anchor?: ReportRelation) =>
    related.filter(
      ({ type, from }) =>
        from === (anchor && relationKey(anchor)) && (type === "parent") === (side === "parent"),
    );
  const sourceKey = (anchor?: ReportRelation) => (anchor ? relationKey(anchor) : "primary");
  const choosingSide = (side: Side, anchor?: ReportRelation) =>
    choosing?.side === side && choosing.from === sourceKey(anchor);

  const relationBox = (relation: ReportRelation, side: Side) => {
    const key = relationKey(relation);
    const name = state.nameOf(relation);
    const anchor = related.find((item) => relationKey(item) === relation.from);
    const names = { primary: anchor ? state.nameOf(anchor) : primary, related: name };
    return (
      <Box
        key={key}
        ref={place(key)}
        tone={side}
        name={name}
        action={
          <Button
            variant="icon"
            aria-label={t("reports.builder.removeRelated", { name })}
            onPress={() => {
              goTo(sourceKey(anchor));
              setChoosing(null);
              setAsking(null);
              state.removeRelation(relation);
            }}
          >
            <Icons.close className="size-4" aria-hidden />
          </Button>
        }
      >
        {asking === key ? (
          <>
            <RadioGroup
              label={t("reports.builder.relationKind")}
              value={relation.include}
              onChange={(value) =>
                state.setInclude(relation, value === "matching" ? "matching" : "all")
              }
              options={(["all", "matching"] as const).map((include) => ({
                value: include,
                label: t(`reports.builder.${include}`),
                description: t(`reports.builder.${include}Text`, names),
              }))}
            />
            <Button
              variant="secondary"
              size="compact"
              className="px-3"
              onPress={() => {
                goTo(key);
                setAsking(null);
              }}
            >
              {t("reports.builder.done")}
            </Button>
          </>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <p>{t(`reports.builder.${relation.include}Text`, names)}</p>
            <Button
              variant="icon"
              aria-label={t("reports.builder.include", { name })}
              onPress={() => {
                goTo(key);
                setAsking(key);
              }}
            >
              <Icons.fieldEdit className="size-4" aria-hidden />
            </Button>
          </div>
        )}
      </Box>
    );
  };
  const chooser = (side: Side, anchor?: ReportRelation) => {
    const options = state.freeOptions(side, anchor);
    const from = sourceKey(anchor);
    const title = t(`reports.builder.${side}Title`, {
      name: anchor ? state.nameOf(anchor) : primary,
    });
    return (
      <Box
        ref={place(`${from} ${side}`)}
        tone={side}
        name={t(`reports.builder.${side}`)}
        action={
          <Button
            variant="icon"
            aria-label={t("common.actions.cancel")}
            onPress={() => {
              goTo(from);
              setChoosing(null);
            }}
          >
            <Icons.close className="size-4" aria-hidden />
          </Button>
        }
      >
        <SearchableSelect
          label={title}
          hideLabel
          valueText={t("reports.builder.choose")}
          options={options}
          optionKey={({ key }) => key}
          optionText={({ label }) => label}
          selectedKey={null}
          searchLabel={t("common.actions.search")}
          listClassName="max-h-60 overflow-y-auto"
          panelTitle={title}
          onSelect={({ option, key }) =>
            void state.addRelation(option).then((added) => {
              if (!added) return;
              goTo(key);
              setChoosing(null);
              if (side === "child") setAsking(key);
            })
          }
        >
          {({ key, label }) => <SelectItem id={key}>{label}</SelectItem>}
        </SearchableSelect>
      </Box>
    );
  };
  const add = (side: Side, anchor?: ReportRelation) =>
    !choosingSide(side, anchor) &&
    state.freeOptions(side, anchor).length > 0 && (
      <Button
        variant="secondary"
        size="compact"
        aria-label={
          anchor
            ? t(`reports.builder.${side}Title`, { name: state.nameOf(anchor) })
            : t(`reports.builder.${side}Add`)
        }
        isDisabled={state.adding}
        onPress={() => {
          const from = sourceKey(anchor);
          goTo(`${from} ${side}`);
          setChoosing({ side, from });
        }}
        className={look[side].border}
      >
        <Icons.plus className="size-4" aria-hidden />
      </Button>
    );
  const parents = onSide("parent");
  const children = onSide("child");
  const branch = (anchor: ReportRelation): ReactNode => {
    const above = onSide("parent", anchor);
    const below = onSide("child", anchor);
    const chooseParent = choosingSide("parent", anchor);
    const chooseChild = choosingSide("child", anchor);
    return (
      <div key={relationKey(anchor)} className="max-w-full space-y-2">
        <div className="flex flex-wrap gap-4 empty:hidden">
          {above.map((relation) => relationBox(relation, "parent"))}
          {chooseParent && chooser("parent", anchor)}
        </div>
        {(above.length > 0 || chooseParent) && <Arrow />}
        {add("parent", anchor)}
        {relationBox(anchor, "child")}
        {add("child", anchor)}
        {(below.length > 0 || chooseChild) && <Arrow />}
        <div className="flex flex-wrap gap-4 empty:hidden md:ml-8">
          {below.map(branch)}
          {chooseChild && chooser("child", anchor)}
        </div>
      </div>
    );
  };
  return (
    <div className="space-y-6 rounded-lg border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center gap-6">
        <h2 className="text-lg font-semibold">{t("reports.builder.chooseRelated")}</h2>
        <ul className="flex gap-4 text-text-muted">
          {(["parent", "child"] as const).map((side) => (
            <li key={side} className="flex items-center gap-2">
              <span className={`size-2.5 rounded-full ${look[side].dot}`} aria-hidden />
              {t(`reports.builder.${side}`)}
            </li>
          ))}
        </ul>
      </div>
      <p className="max-w-3xl text-text-muted">{t("reports.builder.relatedHint")}</p>
      {/* From the upper left to the lower right, as one belongs to the other. */}
      <div className="overflow-x-auto pb-4">
        <div className="flex flex-wrap gap-4">
          {parents.map((relation) => relationBox(relation, "parent"))}
          {choosingSide("parent") && chooser("parent")}
        </div>
        {(parents.length > 0 || choosingSide("parent")) && <Arrow />}
        <div className="space-y-2 md:ml-24">
          {add("parent")}
          <Box ref={place("primary")} tone="primary" name={primary}>
            <p>{t("reports.builder.showAll", { name: primary })}</p>
          </Box>
          {add("child")}
        </div>
        <div className="md:ml-48">
          {(children.length > 0 || choosingSide("child")) && <Arrow />}
          <div className="flex flex-wrap gap-4">
            {children.map(branch)}
            {choosingSide("child") && chooser("child")}
          </div>
        </div>
      </div>
    </div>
  );
}
