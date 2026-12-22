import type { LayoutDefinition } from "@crm/core/customization";
import { type FieldsApiResult, sendFieldCommand } from "./fields-api";

/** Sends one revisioned layout patch command to the existing settings route. */
export function saveLayout(
  orgSlug: string,
  module: string,
  expectedRevision: string,
  layout: LayoutDefinition,
): Promise<FieldsApiResult> {
  return sendFieldCommand(orgSlug, module, "PATCH", "layouts", expectedRevision, {
    type: "layout.patch",
    layout,
  });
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
  const id = `${layout.id}:section:${Date.now()}`;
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

/** Pure helper to hide a field from all sections */
export function hideField(layout: LayoutDefinition, fieldId: string): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.map((s) => ({
      ...s,
      fields: s.fields.filter((id) => id !== fieldId),
      columns: s.columns.map((col) => col.filter((id) => id !== fieldId)),
    })),
  };
}
