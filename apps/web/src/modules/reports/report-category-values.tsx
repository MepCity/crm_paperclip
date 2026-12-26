"use client";

import {
  MAX_REPORT_CATEGORIES,
  MAX_REPORT_CATEGORY_NAME,
} from "@crm/core/definitions/report-categories";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";

export interface CategoryOption {
  id: string;
  label: string;
}

export interface ValueCategory {
  name: string;
  values: string[];
}

const matches = (label: string, query: string) =>
  label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

function Search({ query, onChange }: { query: string; onChange(value: string): void }) {
  const t = useUiTranslations();
  return (
    <TextField
      type="search"
      label={t("common.actions.search")}
      placeholder={t("common.actions.search")}
      hideLabel
      value={query}
      onChange={onChange}
    />
  );
}

function ValueChoices({
  options,
  selected,
  onChange,
}: {
  options: readonly CategoryOption[];
  selected: ReadonlySet<string>;
  onChange(id: string, checked: boolean): void;
}) {
  return (
    <div className="max-h-52 space-y-2 overflow-auto px-1 py-2">
      {options.map(({ id, label }) => (
        <Checkbox
          key={id}
          label={label}
          isSelected={selected.has(id)}
          onChange={(checked) => onChange(id, checked)}
        />
      ))}
    </div>
  );
}

const toggle = (selected: ReadonlySet<string>, id: string, checked: boolean) => {
  const values = new Set(selected);
  if (checked) values.add(id);
  else values.delete(id);
  return values;
};

export function CategoryActions({
  name,
  onManage,
  onDelete,
}: {
  name: string;
  onManage(): void;
  onDelete(): void;
}) {
  const t = useUiTranslations();
  const label = t("reports.category.actions", { name });
  return (
    <MenuTrigger>
      <Button
        variant="icon"
        aria-label={label}
        className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
      >
        <Icons.ellipsis className="size-4" aria-hidden />
      </Button>
      <Menu aria-label={label}>
        <MenuItem onAction={onManage}>{t("reports.category.manage")}</MenuItem>
        <MenuItem variant="danger" onAction={onDelete}>
          {t("reports.category.delete")}
        </MenuItem>
      </Menu>
    </MenuTrigger>
  );
}

function ValueCategoryDialog({
  categories,
  index,
  values,
  options,
  onCancel,
  onDone,
}: {
  categories: ValueCategory[];
  index: number | null;
  values: ReadonlySet<string>;
  options: readonly CategoryOption[];
  onCancel(): void;
  onDone(category: ValueCategory): void;
}) {
  const t = useUiTranslations();
  const title = useId();
  const [name, setName] = useState(index === null ? "" : (categories[index]?.name ?? ""));
  const [selected, setSelected] = useState(values);
  const [query, setQuery] = useState("");
  const [attempted, setAttempted] = useState(false);
  const label = name.trim();
  const error = !label
    ? t("reports.category.nameRequired")
    : categories.some((category, place) => category.name === label && place !== index)
      ? t("reports.category.duplicateName")
      : "";
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={title}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(480px, 95vw)", maxHeight: "90dvh", overflow: "auto" }}
    >
      <div className="space-y-4 p-6">
        <h2 id={title} className="text-lg font-semibold">
          {t("reports.category.create")}
        </h2>
        <TextField
          label={t("reports.category.categoryName")}
          placeholder={t("reports.category.nameInput")}
          maxLength={MAX_REPORT_CATEGORY_NAME}
          value={name}
          onChange={setName}
          isRequired
          isInvalid={attempted && Boolean(error)}
          errorMessage={attempted ? error : undefined}
        />
        <fieldset>
          <legend className="mb-2 font-semibold">{t("reports.category.selectValues")}</legend>
          <Search query={query} onChange={setQuery} />
          <ValueChoices
            options={options.filter((option) => matches(option.label, query))}
            selected={selected}
            onChange={(id, checked) => setSelected(toggle(selected, id, checked))}
          />
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            isDisabled={!selected.size}
            onPress={() => {
              setAttempted(true);
              if (!error) onDone({ name: label, values: [...selected] });
            }}
          >
            {t("reports.builder.done")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

export function PicklistCategories({
  categories,
  options,
  onChange,
  onWindowChange,
}: {
  categories: ValueCategory[];
  options: readonly CategoryOption[];
  onChange(value: ValueCategory[]): void;
  onWindowChange(open: boolean): void;
}) {
  const t = useUiTranslations();
  const title = useId();
  const [query, setQuery] = useState("");
  const [remainingOpen, setRemainingOpen] = useState(false);
  const [remainingQuery, setRemainingQuery] = useState("");
  const remainingDone = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editor, setEditor] = useState<{
    index: number | null;
    values: ReadonlySet<string>;
  } | null>(null);
  useEffect(() => {
    if (!remainingOpen || editor || selected.size || !returnFocus.current) return;
    returnFocus.current = false;
    remainingDone.current?.focus();
  }, [remainingOpen, selected, editor]);
  const clearSelection = () => {
    returnFocus.current = remainingOpen;
    setSelected(new Set());
  };
  const assigned = new Set(categories.flatMap(({ values }) => values));
  const remaining = options.filter(({ id }) => !assigned.has(id));
  const labels = new Map(options.map(({ id, label }) => [id, label]));
  const atLimit = categories.length >= MAX_REPORT_CATEGORIES;
  const openEditor = (index: number | null, values: ReadonlySet<string>) => {
    setEditor({ index, values });
    onWindowChange(true);
  };
  const create = (values: ReadonlySet<string> = new Set()) => openEditor(null, values);
  const closeEditor = () => {
    setEditor(null);
    onWindowChange(remainingOpen);
  };
  const closeRemaining = () => {
    setRemainingOpen(false);
    onWindowChange(false);
  };
  function put(category: ValueCategory, index: number | null) {
    onChange(
      index === null
        ? [...categories, category]
        : categories.map((item, place) => (place === index ? category : item)),
    );
    clearSelection();
  }

  return (
    <section className="space-y-3">
      {categories.length === 0 ? (
        <div className="space-y-3 rounded border border-border p-4 text-center">
          <p>{t("reports.category.empty")}</p>
          <Button variant="secondary" onPress={() => create()}>
            {t("reports.category.create")}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold">{t("reports.category.categories")}</h3>
            <Button
              variant="secondary"
              isDisabled={atLimit || remaining.length === 0}
              onPress={() => create()}
            >
              {t("reports.category.newCategory")}
            </Button>
          </div>
          <Search query={query} onChange={setQuery} />
          <ul className="max-h-52 divide-y divide-border overflow-auto">
            {categories.map(
              ({ name, values }, index) =>
                (matches(name, query) ||
                  values.some((value) => matches(labels.get(value) ?? value, query))) && (
                  <li key={name} className="group flex items-start gap-2 py-2">
                    <details className="min-w-0 flex-1">
                      <summary className="cursor-pointer break-words">
                        {name}{" "}
                        <span className="ml-2 rounded-full bg-surface-secondary px-2">
                          {values.length}
                        </span>
                      </summary>
                      <ul className="space-y-1 pl-5 pt-2">
                        {values.map((value) => (
                          <li key={value}>{labels.get(value) ?? value}</li>
                        ))}
                      </ul>
                    </details>
                    <CategoryActions
                      name={name}
                      onManage={() => openEditor(index, new Set(values))}
                      onDelete={() => onChange(categories.filter((_, place) => place !== index))}
                    />
                  </li>
                ),
            )}
          </ul>
        </>
      )}
      <Button
        variant="ghost"
        className="px-0 text-primary"
        onPress={() => {
          setRemainingQuery("");
          setSelected(new Set());
          setRemainingOpen(true);
          onWindowChange(true);
        }}
      >
        {t("reports.category.remaining", { count: remaining.length, total: options.length })}
      </Button>
      {remainingOpen && (
        <TopAlignedModal
          isOpen
          aria-labelledby={title}
          isKeyboardDismissDisabled={editor !== null}
          onOpenChange={(open) => !open && closeRemaining()}
          panelStyle={{ width: "min(520px, 95vw)", maxHeight: "90dvh", overflow: "auto" }}
        >
          <div className="space-y-4 p-6">
            <h2 id={title} className="text-lg font-semibold">
              {t("reports.category.uncategorized", { count: remaining.length })}
            </h2>
            <Search query={remainingQuery} onChange={setRemainingQuery} />
            {selected.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span role="status">
                  {t("reports.category.selected", { count: selected.size })}
                </span>
                <Button variant="ghost" onPress={clearSelection}>
                  {t("reports.category.clear")}
                </Button>
                <MenuTrigger>
                  <Button variant="secondary">{t("reports.category.moveTo")}</Button>
                  <Menu aria-label={t("reports.category.moveTo")}>
                    {categories.map((category, index) => (
                      <MenuItem
                        key={category.name}
                        onAction={() =>
                          put({ ...category, values: [...category.values, ...selected] }, index)
                        }
                      >
                        {category.name}
                      </MenuItem>
                    ))}
                    {categories.length > 0 && <MenuDivider />}
                    <MenuItem isDisabled={atLimit} onAction={() => create(selected)}>
                      {t("reports.category.newCategory")}
                    </MenuItem>
                  </Menu>
                </MenuTrigger>
              </div>
            )}
            <ValueChoices
              options={remaining.filter(({ label }) => matches(label, remainingQuery))}
              selected={selected}
              onChange={(id, checked) => setSelected(toggle(selected, id, checked))}
            />
            <div className="flex justify-end">
              <Button ref={remainingDone} onPress={closeRemaining}>
                {t("reports.builder.done")}
              </Button>
            </div>
          </div>
          {editor && (
            <ValueCategoryDialog
              categories={categories}
              {...editor}
              options={remaining}
              onCancel={closeEditor}
              onDone={(category) => {
                put(category, editor.index);
                closeEditor();
                toast({
                  variant: "success",
                  title: t("reports.category.created", { name: category.name }),
                });
              }}
            />
          )}
        </TopAlignedModal>
      )}
      {editor && !remainingOpen && (
        <ValueCategoryDialog
          categories={categories}
          {...editor}
          options={[
            ...remaining,
            ...(editor.index === null
              ? []
              : (categories[editor.index]?.values ?? []).map((id) => ({
                  id,
                  label: labels.get(id) ?? id,
                }))),
          ]}
          onCancel={closeEditor}
          onDone={(category) => {
            put(category, editor.index);
            if (editor.index === null)
              toast({
                variant: "success",
                title: t("reports.category.created", { name: category.name }),
              });
            closeEditor();
          }}
        />
      )}
    </section>
  );
}
