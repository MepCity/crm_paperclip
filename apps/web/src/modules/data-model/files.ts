import { neutralizeCell, serializeCsv } from "@crm/core/transfer/csv";
import { BOX, bounds, drawLines, placeBoxes } from "./layout";
import { dashOf } from "./map";
import type { DataModel, Entity, EntityKind, ModelField } from "./model";
import type { ModelNames } from "./names";

/** Colours of the saved file: it is always light, whatever the person's screen looks like. */
const STRIPES: Record<EntityKind, string> = {
  system: "#3b5bdb",
  made: "#087f5b",
  subform: "#c2410c",
  linking: "#7048e8",
  history: "#5c677d",
  attached: "#5c677d",
};
const LINE = { plain: "#8592ab" } as const;

const escaped = (text: string) =>
  text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);
const cut = (text: string, length: number) =>
  [...text].length > length ? `${[...text].slice(0, length - 1).join("")}…` : text;

/** The whole drawing in its natural size, as a file that any browser or drawing program opens. */
export function drawingSvg(
  model: DataModel,
  names: ModelNames,
  fieldsOf: (entity: Entity) => readonly ModelField[],
  developer: boolean,
  moreText: (count: number) => string,
): string {
  const entities = new Map(model.entities.map((entity) => [entity.id, entity]));
  const boxes = placeBoxes(model, (id) => {
    const entity = entities.get(id);
    return entity ? fieldsOf(entity).length : 0;
  });
  const area = bounds(boxes.values());
  const text = (x: number, y: number, value: string, more = "") =>
    `<text x="${x}" y="${y}" ${more}>${escaped(value)}</text>`;
  const lines = drawLines(model.connections, boxes).map((line) => {
    const dash = dashOf(line);
    const both = line.connections.some(
      ({ kind }) => kind === "multiLookup" || kind === "manyToMany",
    );
    return `<path d="${line.path}" fill="none" stroke="${LINE.plain}" stroke-width="1.5"${dash ? ` stroke-dasharray="${dash}"` : ""} marker-end="url(#a)"${both ? ' marker-start="url(#a)"' : ""}/>`;
  });
  const drawn = [...boxes.values()].flatMap((box) => {
    const entity = entities.get(box.id);
    if (!entity) return [];
    const fields = fieldsOf(entity);
    const rows = fields.slice(0, BOX.rows).flatMap((field, index) => {
      const y = box.y + BOX.head + BOX.row * index + 15;
      return [
        text(
          box.x + 12,
          y,
          cut(developer ? field.apiName : names.field(entity, field), 22),
          'font-size="11"',
        ),
        text(
          box.x + BOX.width - 12,
          y,
          cut(names.type(field), 14),
          'font-size="11" fill="#616e88" text-anchor="end"',
        ),
      ];
    });
    if (fields.length > BOX.rows)
      rows.push(
        text(
          box.x + 12,
          box.y + BOX.head + BOX.row * BOX.rows + 15,
          moreText(fields.length - BOX.rows),
          'font-size="11" fill="#616e88"',
        ),
      );
    return [
      `<g><title>${escaped(names.entity(entity.id))}</title>`,
      `<rect x="${box.x}" y="${box.y}" width="${BOX.width}" height="${box.height}" rx="5" fill="#ffffff" stroke="#ced0e1"/>`,
      `<rect x="${box.x}" y="${box.y}" width="${BOX.width}" height="4" fill="${STRIPES[entity.kind]}"/>`,
      text(
        box.x + 12,
        box.y + 21,
        cut(names.entity(entity.id), 32),
        'font-size="13" font-weight="600"',
      ),
      text(
        box.x + 12,
        box.y + 37,
        cut(developer ? entity.apiName : names.kind(entity), 36),
        'font-size="11" fill="#616e88"',
      ),
      ...rows,
      "</g>",
    ];
  });
  const [width, height] = [area.width + 80, area.height + 80];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${area.x - 40} ${area.y - 40} ${width} ${height}" font-family="system-ui, sans-serif" fill="#313949">`,
    `<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="${LINE.plain}"/></marker></defs>`,
    `<rect x="${area.x - 40}" y="${area.y - 40}" width="${width}" height="${height}" fill="#ffffff"/>`,
    ...lines,
    ...drawn,
    "</svg>",
  ].join("\n");
}

/** Names come from people, so a cell never starts a formula in a spreadsheet program. */
const csv = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  `\ufeff${serializeCsv(
    [...head],
    rows.map((row) => row.map(neutralizeCell)),
  )}`;

export interface TableWords {
  entity: string;
  apiName: string;
  kind: string;
  field: string;
  dataType: string;
  mandatory: string;
  unique: string;
  from: string;
  to: string;
  lists: string;
  yes: string;
  no: string;
}
/** Every field of the entities shown, whatever the boxes show of them. */
export const fieldsCsv = (model: DataModel, names: ModelNames, words: TableWords): string =>
  csv(
    [
      words.entity,
      `${words.entity} (${words.apiName})`,
      words.kind,
      words.field,
      `${words.field} (${words.apiName})`,
      words.dataType,
      words.mandatory,
      words.unique,
    ],
    model.entities.flatMap((entity) =>
      entity.fields.map((field) => [
        names.entity(entity.id),
        entity.id,
        names.kind(entity),
        names.field(entity, field),
        field.apiName,
        names.type(field),
        field.required ? words.yes : words.no,
        field.unique ? words.yes : words.no,
      ]),
    ),
  );
export const connectionsCsv = (model: DataModel, names: ModelNames, words: TableWords): string =>
  csv(
    [
      words.from,
      `${words.from} (${words.apiName})`,
      words.to,
      `${words.to} (${words.apiName})`,
      words.kind,
      words.field,
      `${words.field} (${words.apiName})`,
      words.lists,
    ],
    model.connections.map((connection) => {
      const holder = names.entityOf(connection.from);
      const { field } = connection;
      return [
        names.entity(connection.from),
        connection.from,
        names.entity(connection.to),
        connection.to,
        names.connection(connection),
        field && holder ? names.field(holder, field) : "",
        field?.apiName ?? "",
        connection.lists.map((list) => names.list(list)).join("; "),
      ];
    }),
  );
