"use client";

import { isAttachmentParent } from "@crm/core/attachments/modules";
import { isAppError } from "@crm/core/errors";
import type { Criteria, FieldValue, ModuleApiName, RecordData } from "@crm/core/records";
import { MADE_NAME_FIELD } from "@crm/core/records/made-modules";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Button } from "@/components/ui/button";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUtilityLabel } from "@/i18n/utility-labels";
import {
  useAccountChildren,
  useCreateRecord,
  useDeleteRecords,
  useRecordList,
  useUpdateRecord,
  useUserNames,
  useViews,
} from "@/lib/api/client/hooks";
import { referenceCriteria } from "@/lib/records/parent-activities";
import { useStableTranslations } from "@/lib/records/use-stable-translations";
import {
  NoteAttachmentList,
  useNoteAttachments,
  useUploadNoteAttachments,
} from "./note-attachments";
import { NoteColorPicker } from "./note-color-picker";
import { NoteComposer, type NoteDraft } from "./note-composer";
import { NoteContent } from "./note-content";
import { NoteFormatToolbar } from "./note-format-toolbar";
import { NoteLinkPopover } from "./note-link-popover";
import { NoteList, type NoteListItem, type NoteScope } from "./note-list";
import type { NoteSortOrder } from "./note-sort";

const PAGE_SIZE = 100;
const NAME_FIELDS = [
  "Full_Name",
  "Account_Name",
  "Deal_Name",
  "Campaign_Name",
  "Subject",
  "Solution_Title",
  "Last_Name",
  "Company",
  MADE_NAME_FIELD,
];

export interface NotesCardBodyProps {
  parentModule: ModuleApiName;
  parentRecord: RecordData;
  recordPath: (module: ModuleApiName, id: string) => string;
}

function text(value: FieldValue | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function parentLabel(moduleName: string, record: RecordData): string {
  for (const name of NAME_FIELDS) {
    const value = text(record.fields[name]);
    if (value) return `${moduleName}: ${value}`;
  }
  return moduleName;
}

function toolbar(exec: (command: string, value?: string, text?: string) => void) {
  return (
    <NoteFormatToolbar
      onCommand={exec}
      colorPicker={NoteColorPicker}
      linkPopover={NoteLinkPopover}
    />
  );
}

function EditComposerWithBudget({
  noteId,
  ...props
}: { noteId: string } & React.ComponentProps<typeof NoteComposer>) {
  const query = useNoteAttachments(noteId);
  const existing = query.data ?? [];
  return (
    <NoteComposer
      {...props}
      attachments={<NoteAttachmentList noteId={noteId} editable />}
      attachedCount={existing.length}
      attachedBytes={existing.reduce((sum, a) => sum + a.size, 0)}
    />
  );
}

interface PageResult {
  records: readonly RecordData[];
  moreRecords: boolean;
}

function NotesPageLoader({
  viewId,
  page,
  filters,
  onLoaded,
}: {
  viewId: string;
  page: number;
  filters: Criteria;
  onLoaded: (page: number, result: PageResult) => void;
}) {
  const query = useMemo(
    () => ({ viewId, page, perPage: PAGE_SIZE, filters }),
    [viewId, page, filters],
  );
  const list = useRecordList("Notes", query, { enabled: Boolean(viewId) });
  const lastKeyRef = useRef<string>("");

  useEffect(() => {
    if (list.data && !list.isPlaceholderData) {
      const records = (list.data.records ?? []) as readonly RecordData[];
      const moreRecords = Boolean(list.data.moreRecords);
      const key = JSON.stringify({ records, moreRecords });
      if (lastKeyRef.current !== key) {
        lastKeyRef.current = key;
        onLoaded(page, { records, moreRecords });
      }
    }
  }, [page, list.data, list.isPlaceholderData, onLoaded]);

  return null;
}

export function NotesCardBody({ parentModule, parentRecord, recordPath }: NotesCardBodyProps) {
  const canAttach = isAttachmentParent(parentModule);
  const copy = useUtilityLabel();
  const t = useStableTranslations();
  const display = useMetadataDisplayAdapter();
  const views = useViews("Notes");
  const userNames = useUserNames();
  const viewId = useMemo(
    () => views.data?.find((view) => view.isDefault)?.id ?? views.data?.[0]?.id ?? null,
    [views.data],
  );
  // An account also lists the notes of its contacts and deals until the reader narrows it.
  const [scope, setScope] = useState<NoteScope>("all");
  const rollUpFrom = parentModule === "Accounts" ? parentRecord.id : null;
  const {
    data: contacts,
    isLoading: contactsLoading,
    isError: contactsError,
  } = useAccountChildren("Contacts", rollUpFrom);
  const {
    data: deals,
    isLoading: dealsLoading,
    isError: dealsError,
  } = useAccountChildren("Deals", rollUpFrom);
  const wholeReady =
    viewId !== null &&
    contacts !== undefined &&
    deals !== undefined &&
    !contactsError &&
    !dealsError;
  const ready = scope === "all" ? wholeReady : viewId !== null;
  const parents = useMemo(
    () =>
      rollUpFrom === null || contacts === undefined || deals === undefined
        ? []
        : [
            ...contacts.map((child) => ({ child, title: "Contacts" as const })),
            ...deals.map((child) => ({ child, title: "Deals" as const })),
          ].slice(0, 499),
    [rollUpFrom, contacts, deals],
  );
  const [wholeQuery, ownQuery] = useMemo(() => {
    const own = { module: parentModule, id: parentRecord.id };
    const notesOf = (references: Parameters<typeof referenceCriteria>[1]) => ({
      viewId: viewId ?? "pending",
      page: 1,
      perPage: PAGE_SIZE,
      filters: referenceCriteria("Parent_Id", references),
    });
    return [notesOf([own, ...parents.map(({ child }) => child)]), notesOf([own])] as const;
  }, [viewId, parentModule, parentRecord.id, parents]);
  const query = scope === "all" ? wholeQuery : ownQuery;
  const { filters } = query;
  const list = useRecordList("Notes", query, { enabled: ready });
  // The rail counts the whole list, also while the reader has narrowed it.
  const whole = useRecordList("Notes", wholeQuery, { enabled: wholeReady });
  useReportRelatedCount(
    whole.data && !whole.isPlaceholderData
      ? whole.data.records.length + (whole.data.moreRecords ? 1 : 0)
      : undefined,
    views.isError || contactsError || dealsError || whole.isError,
  );
  const create = useCreateRecord("Notes");
  const update = useUpdateRecord("Notes");
  const remove = useDeleteRecords("Notes");

  const [pageCount, setPageCount] = useState(1);
  const [extraPages, setExtraPages] = useState<Map<number, PageResult>>(new Map());
  const [pagingQuery, setPagingQuery] = useState(query);
  if (pagingQuery !== query) {
    setPagingQuery(query);
    setPageCount(1);
    setExtraPages(new Map());
  }

  const handlePageLoaded = useCallback((page: number, res: PageResult) => {
    setExtraPages((prev) => {
      const next = new Map(prev);
      next.set(page, res);
      return next;
    });
  }, []);

  const [sort, setSort] = useState<NoteSortOrder>("recentLast");
  const [composing, setComposing] = useState(false);
  const [editing, setEditing] = useState<RecordData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const open = () => {
      setError(null);
      setComposing(true);
    };
    window.addEventListener("crm:notes-compose", open);
    return () => window.removeEventListener("crm:notes-compose", open);
  }, []);
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const upload = useUploadNoteAttachments();

  const page1Records = (list.data?.records ?? []) as readonly RecordData[];
  const page1MoreRecords = Boolean(list.data?.moreRecords);

  const records = useMemo(() => {
    const seen = new Set<string>();
    const combined: RecordData[] = [];
    for (const r of page1Records) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        combined.push(r);
      }
    }
    for (let p = 2; p <= pageCount; p++) {
      const pageData = extraPages.get(p);
      if (pageData) {
        for (const r of pageData.records) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            combined.push(r);
          }
        }
      }
    }
    return combined;
  }, [page1Records, pageCount, extraPages]);

  const hasMore =
    pageCount === 1 ? page1MoreRecords : Boolean(extraPages.get(pageCount)?.moreRecords);
  const items = useMemo<NoteListItem[]>(() => {
    const label = parentLabel(display.getModulePlural(parentModule), parentRecord);
    const href = recordPath(parentModule, parentRecord.id);
    return records.map((record) => {
      const at = record.fields.Parent_Id;
      const atId = at && typeof at === "object" && "id" in at ? at.id : null;
      const under = parents.find(({ child }) => child.id === atId);
      const by = record.fields.Created_By ?? record.fields.Owner;
      const id = by && typeof by === "object" && "id" in by ? String(by.id) : text(by);
      const name =
        by && typeof by === "object" && "name" in by && typeof by.name === "string"
          ? by.name
          : ((id && userNames[id]) ?? "");
      return {
        id: record.id,
        title: text(record.fields.Note_Title),
        body: <NoteContent html={text(record.fields.Note_Content) ?? ""} />,
        parentLabel: under
          ? [display.getModulePlural(under.title), under.child.name].filter(Boolean).join(": ")
          : label,
        parentHref: under ? recordPath(under.title, under.child.id) : href,
        createdAt: text(record.fields.Created_Time) ?? new Date(0).toISOString(),
        attachments: (
          <NoteAttachmentList noteId={record.id} uploadError={uploadErrors[record.id]} />
        ),
        authorName: name,
        canEdit: true,
        canDelete: true,
      };
    });
  }, [records, userNames, parentModule, parentRecord, recordPath, uploadErrors, parents, display]);

  const fail = useCallback(
    (e: unknown) => {
      if (isAppError(e) && e.code === "unauthenticated") {
        setError(t("records.form.sessionExpired"));
        return;
      }
      setError(e instanceof Error && e.message ? e.message : t("recordUi.notes.saveFailed"));
    },
    [t],
  );

  const sendFiles = async (noteId: string, files: File[] | undefined) => {
    if (!files || files.length === 0) return;
    const failed = await upload(noteId, files);
    setUploadErrors((current) => {
      const { [noteId]: _drop, ...rest } = current;
      return failed.length === 0
        ? rest
        : { ...rest, [noteId]: t("recordUi.notes.uploadFailed", { names: failed.join(", ") }) };
    });
  };

  const saveNew = async (draft: NoteDraft) => {
    setError(null);
    try {
      const created = await create.mutateAsync({
        Parent_Id: { module: parentModule, id: parentRecord.id },
        Note_Title: draft.title === "" ? null : draft.title,
        Note_Content: draft.content,
      });
      if (created) await sendFiles(created.id, draft.files);
    } catch (e) {
      fail(e);
      throw e;
    }
    setComposing(false);
  };

  const saveEdit = (id: string) => async (draft: NoteDraft) => {
    setError(null);
    try {
      await update.mutateAsync({
        id,
        input: {
          Note_Title: draft.title === "" ? null : draft.title,
          Note_Content: draft.content,
        },
      });
      await sendFiles(id, draft.files);
    } catch (e) {
      fail(e);
      throw e;
    }
    setEditing(null);
  };

  const onDelete = async (id: string) => {
    setError(null);
    try {
      await remove.mutateAsync([id]);
    } catch {
      setError(t("recordUi.notes.deleteFailed"));
    }
  };

  const rollsUp = scope === "all";
  const loadFailed =
    views.isError || (rollsUp && (contactsError || dealsError)) || (ready && list.isError);
  const loading =
    views.isLoading ||
    (rollsUp && (contactsLoading || dealsLoading)) ||
    (ready && (list.isLoading || list.isPlaceholderData));
  const status = loadFailed ? (
    <RelatedRecordsListError />
  ) : loading ? (
    <div role="status" data-part="empty" className="py-8 text-center text-md text-text-empty">
      {copy("Loading...")}
    </div>
  ) : undefined;

  return (
    <div className="flex flex-col gap-3 py-4" data-testid="notes-card-body">
      {ready &&
        !status &&
        Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) => i + 2).map((page) => (
          <NotesPageLoader
            key={page}
            viewId={query.viewId}
            filters={filters}
            page={page}
            onLoaded={handlePageLoaded}
          />
        ))}
      <NoteList
        items={items}
        status={status}
        sort={sort}
        onSortChange={setSort}
        scope={parentModule === "Accounts" ? { value: scope, onChange: setScope } : undefined}
        onEdit={(id) => {
          setError(null);
          setEditing(records.find((record) => record.id === id) ?? null);
        }}
        onDelete={onDelete}
        editingId={editing?.id}
        footer={
          hasMore ? (
            <div className="flex justify-center pt-2">
              <Button variant="secondary" size="sm" onPress={() => setPageCount((p) => p + 1)}>
                {copy("View more")}
              </Button>
            </div>
          ) : null
        }
        renderEditor={(id) => (
          <EditComposerWithBudget
            noteId={id}
            mode="edit"
            canAttach={canAttach}
            expanded
            initial={{
              title: text(editing?.fields.Note_Title) ?? "",
              content: text(editing?.fields.Note_Content) ?? "",
            }}
            onExpand={() => {}}
            onCancel={() => {
              setError(null);
              setEditing(null);
            }}
            onSave={saveEdit(id)}
            saving={update.isPending}
            error={error}
            renderToolbar={toolbar}
          />
        )}
      />
      <div className="flex items-start gap-3">
        <UserAvatarPlaceholder size="32px" />
        <div className="min-w-0 flex-1">
          <NoteComposer
            mode="create"
            canAttach={canAttach}
            expanded={composing}
            onExpand={() => {
              setError(null);
              setComposing(true);
            }}
            onCancel={() => {
              setError(null);
              setComposing(false);
            }}
            onSave={saveNew}
            saving={create.isPending}
            error={composing ? error : null}
            renderToolbar={toolbar}
          />
        </div>
      </div>
      {error && !composing && !editing ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
