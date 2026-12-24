"use client";

import type { ActivityKind, FieldDefinition, ModuleApiName, RecordData } from "@crm/core/records";
import { searchKey } from "@crm/core/text";
import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import { Tab, TabList, Tabs } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModuleProjection } from "@/lib/api/client/hooks";
import { ACTIVITY_MODULE, isShownInCards } from "@/lib/records/parent-activities";
import {
  ACTIVITY_FIELD_LIMIT,
  ACTIVITY_VIEWS,
  type ActivityVariant,
  useActivityFields,
  useActivityView,
} from "./activity-view";
import { ParentActivitiesCardBody } from "./parent-activities-card-body";

const VIEW_LABELS = {
  column: "records.chrome.columnView",
  chronological: "recordTools.activities.chronological",
  tab: "recordTools.activities.tab",
} as const;

const mayAdd = (kind: ActivityKind, variant: ActivityVariant, field: FieldDefinition) =>
  !field.subform &&
  !field.apiName.startsWith("$") &&
  !["fileupload", "imageupload", "subform"].includes(field.dataType) &&
  !isShownInCards(kind, variant, field.apiName);

interface CardProps {
  variant: ActivityVariant;
  title: string;
  parentModule: ModuleApiName;
  parentRecord: RecordData;
  recordPath: (module: ModuleApiName, id: string) => string;
}

/** The view, the fields and the enlarged window of an activity card. */
export function ActivityCardControls(props: CardProps) {
  const { variant, title } = props;
  const t = useUiTranslations();
  const titleId = useId();
  const [open, setOpen] = useState<"fields" | "expanded" | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <ViewMenu variant={variant} />
      <Button
        variant="icon"
        size="compact"
        aria-label={t("recordUi.relatedList.customize")}
        onPress={() => setOpen("fields")}
      >
        <Icons.tablePlus aria-hidden className="size-4" />
      </Button>
      <Button
        variant="icon"
        size="compact"
        aria-label={t("recordUi.relatedList.expand")}
        onPress={() => setOpen("expanded")}
      >
        <Icons.diagonalExpand aria-hidden className="size-4" />
      </Button>
      {open === "fields" ? (
        <ActivityFieldsDialog variant={variant} title={title} onClose={close} />
      ) : null}
      {open === "expanded" ? (
        <TopAlignedModal
          isOpen
          isDismissable
          onOpenChange={(isOpen) => {
            if (!isOpen) close();
          }}
          aria-labelledby={titleId}
          panelStyle={{ width: "95vw" }}
        >
          <div className="flex max-h-[90vh] flex-col text-left">
            <div className="flex items-center justify-between gap-4 border-b border-panel-border px-6 py-4">
              <h2 id={titleId} className="text-xl font-semibold text-text">
                {title}
              </h2>
              <div className="flex items-center gap-3">
                <ViewMenu variant={variant} />
                <Button variant="secondary" onPress={close}>
                  {t("common.actions.close")}
                </Button>
              </div>
            </div>
            <div className="min-h-[50vh] flex-1 overflow-auto px-6 py-4">
              <ParentActivitiesCardBody {...props} />
            </div>
          </div>
        </TopAlignedModal>
      ) : null}
    </>
  );
}

function ViewMenu({ variant }: { variant: ActivityVariant }) {
  const t = useUiTranslations();
  const [view, setView] = useActivityView(variant);
  return (
    <MenuTrigger>
      <Button variant="recordSelector" size="cardSelector">
        <span>{t(VIEW_LABELS[view])}</span>
        <Icons.chevronDown aria-hidden className="size-3 text-(--color-form-caret)" />
      </Button>
      <Menu
        aria-label={t("recordTools.activities.view")}
        selectionMode="single"
        selectedKeys={[view]}
      >
        {ACTIVITY_VIEWS.map((name) => (
          <MenuItem key={name} id={name} onAction={() => setView(name)}>
            {t(VIEW_LABELS[name])}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}

const KINDS = ["task", "meeting", "call"] as const satisfies readonly ActivityKind[];

function ActivityFieldsDialog({
  variant,
  title,
  onClose,
}: {
  variant: ActivityVariant;
  title: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const [kind, setKind] = useState<(typeof KINDS)[number]>("task");
  const [search, setSearch] = useState("");
  const stored = {
    task: useActivityFields(variant, "task"),
    meeting: useActivityFields(variant, "meeting"),
    call: useActivityFields(variant, "call"),
  };
  const [draft, setDraft] = useState({
    task: stored.task[0],
    meeting: stored.meeting[0],
    call: stored.call[0],
  });
  const projection = useModuleProjection(ACTIVITY_MODULE[kind]);
  const names = draft[kind];
  const fields = projection.data
    ? adapter.adaptModule(projection.data).fields.filter((field) => mayAdd(kind, variant, field))
    : [];
  const wanted = searchKey(search.trim());
  const visible = fields.filter((field) => searchKey(field.label).includes(wanted));
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby="activity-fields-title"
      panelStyle={{ width: "min(600px, 95vw)" }}
    >
      <form
        className="space-y-4 p-6 text-left"
        onSubmit={(event) => {
          event.preventDefault();
          for (const name of KINDS) stored[name][1](draft[name]);
          onClose();
        }}
      >
        <h2 id="activity-fields-title" className="text-xl font-semibold text-text">
          {t("recordTools.activities.customize", { list: title })}
        </h2>
        <p className="text-md text-text-muted">
          {t("recordTools.activities.limit", { max: ACTIVITY_FIELD_LIMIT })}
        </p>
        <Tabs
          selectedKey={kind}
          onSelectionChange={(key) => {
            setKind(KINDS.find((name) => name === key) ?? "task");
            setSearch("");
          }}
        >
          <TabList aria-label={t("recordTools.activities.kinds")}>
            {KINDS.map((name) => (
              <Tab key={name} id={name}>
                {adapter.getModulePlural(ACTIVITY_MODULE[name])}
              </Tab>
            ))}
          </TabList>
        </Tabs>
        {projection.isError ? (
          <Alert variant="danger">{t("common.error")}</Alert>
        ) : !projection.data ? (
          <Spinner label={t("common.loading")} />
        ) : (
          <>
            <TextField
              label={t("recordTools.page.cardSearch")}
              hideLabel
              placeholder={t("recordTools.page.cardSearch")}
              value={search}
              onChange={setSearch}
            />
            <ul className="grid max-h-[45vh] gap-2 overflow-auto sm:grid-cols-2">
              {visible.map(({ apiName, label }) => {
                const selected = names.includes(apiName);
                return (
                  <li key={apiName}>
                    <Checkbox
                      label={label}
                      isSelected={selected}
                      isDisabled={!selected && names.length >= ACTIVITY_FIELD_LIMIT}
                      onChange={(next) =>
                        setDraft({
                          ...draft,
                          [kind]: next
                            ? [...names, apiName]
                            : names.filter((name) => name !== apiName),
                        })
                      }
                    />
                  </li>
                );
              })}
            </ul>
            {visible.length ? null : (
              <p className="text-md text-text-muted">{t("recordTools.page.cardNoField")}</p>
            )}
          </>
        )}
        <p className="text-sm text-text-muted">{t("recordTools.activities.note")}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit">{t("common.actions.save")}</Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
