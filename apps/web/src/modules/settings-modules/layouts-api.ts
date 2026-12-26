import type { LayoutDefinition } from "@crm/core/customization";
import { type FieldsApiResult, sendFieldCommand, withFieldRemoved } from "./fields-api";
import type { draftCommand } from "./layout-draft";

export function saveLayoutDraft(
  orgSlug: string,
  module: string,
  expectedRevision: string,
  command: ReturnType<typeof draftCommand>,
): Promise<FieldsApiResult> {
  return sendFieldCommand(orgSlug, module, "PATCH", "layouts", expectedRevision, command);
}

/** A drop position is before a field, or at the end of a column. */
export type FieldPosition = { section: string; column: number; before?: string };

export function placeField(
  layout: LayoutDefinition,
  id: string,
  target: FieldPosition,
): LayoutDefinition {
  if (target.before === id) return layout;
  const section = layout.sections.find(({ id }) => id === target.section);
  if (!section?.columns[target.column]) return layout;
  const rest = withFieldRemoved(layout, id);
  return {
    ...rest,
    sections: rest.sections.map((section) => {
      if (section.id !== target.section) return section;
      const columns = section.columns.map((column, index) => {
        if (index !== target.column) return column;
        const next = [...column];
        const before = target.before === undefined ? -1 : next.indexOf(target.before);
        next.splice(before < 0 ? next.length : before, 0, id);
        return next;
      });
      const undisplayed = section.fields.filter(
        (member) => !section.columns.flat().includes(member),
      );
      return { ...section, columns, fields: [...columns.flat(), ...undisplayed] };
    }),
  };
}

/** Pure helper to reorder sections in layout */
export function reorderSection(
  layout: LayoutDefinition,
  fromIndex: number,
  toIndex: number,
): LayoutDefinition {
  if (fromIndex < 0 || fromIndex >= layout.sections.length) return layout;
  if (toIndex < 0 || toIndex >= layout.sections.length) return layout;
  const sections = [...layout.sections];
  const [removed] = sections.splice(fromIndex, 1);
  if (!removed) return layout;
  sections.splice(toIndex, 0, removed);
  return { ...layout, sections };
}

/** Pure helper to add a section to layout */
export function addSection(
  layout: LayoutDefinition,
  label: string,
  columnCount: 1 | 2 = 2,
): LayoutDefinition {
  const cleanLabel = label.trim() || `Section ${layout.sections.length + 1}`;
  const id = `${layout.id}:section:${crypto.randomUUID()}`;
  const columns: string[][] = columnCount === 1 ? [[]] : [[], []];
  return {
    ...layout,
    sections: [
      ...layout.sections,
      {
        id,
        label: cleanLabel,
        columnCount,
        columns,
        fields: [],
      },
    ],
  };
}

/** Pure helper to rename a section */
export function renameSection(
  layout: LayoutDefinition,
  sectionId: string,
  label: string,
): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.map((s) => (s.id === sectionId ? { ...s, label } : s)),
  };
}

/** Pure helper to change column count (1 or 2) */
export function setSectionColumnCount(
  layout: LayoutDefinition,
  sectionId: string,
  columnCount: 1 | 2,
): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.map((s) => {
      if (s.id !== sectionId) return s;
      if (s.columnCount === columnCount) return s;
      if (columnCount === 1) {
        const merged = [...(s.columns[0] ?? []), ...(s.columns[1] ?? [])];
        return {
          ...s,
          columnCount: 1,
          columns: [merged],
        };
      }
      // Switching to 2 columns
      return {
        ...s,
        columnCount: 2,
        columns: [s.columns[0] ?? [], []],
      };
    }),
  };
}

/** Pure helper to remove a section */
export function removeSection(layout: LayoutDefinition, sectionId: string): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.filter((s) => s.id !== sectionId),
  };
}

/** Pure helper to reorder field within a column */
export function moveFieldInColumn(
  layout: LayoutDefinition,
  sectionId: string,
  columnIndex: number,
  fromIndex: number,
  toIndex: number,
): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.map((s) => {
      if (s.id !== sectionId) return s;
      const col = s.columns[columnIndex];
      if (!col || fromIndex < 0 || fromIndex >= col.length || toIndex < 0 || toIndex >= col.length)
        return s;
      const newCol = [...col];
      const [moved] = newCol.splice(fromIndex, 1);
      if (!moved) return s;
      newCol.splice(toIndex, 0, moved);
      const newColumns = s.columns.map((c, idx) => (idx === columnIndex ? newCol : c));
      return {
        ...s,
        columns: newColumns,
      };
    }),
  };
}

/** Pure helper to move field between columns of the same section */
export function moveFieldToColumn(
  layout: LayoutDefinition,
  sectionId: string,
  fromColumnIndex: number,
  toColumnIndex: number,
  fieldId: string,
): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.map((s) => {
      if (s.id !== sectionId) return s;
      const fromCol = s.columns[fromColumnIndex];
      const toCol = s.columns[toColumnIndex];
      if (!fromCol || !toCol || !fromCol.includes(fieldId)) return s;
      const newFromCol = fromCol.filter((id) => id !== fieldId);
      const newToCol = [...toCol, fieldId];
      return {
        ...s,
        columns: s.columns.map((col, idx) =>
          idx === fromColumnIndex ? newFromCol : idx === toColumnIndex ? newToCol : col,
        ),
      };
    }),
  };
}
