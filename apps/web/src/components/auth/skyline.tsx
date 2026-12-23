/**
 * The city of the signed-out pages: one line runs through it from edge to edge, the way a riser
 * runs through a building, and ends at the door the visitor signs in at. Pure decoration, drawn in
 * the design tokens; it carries no text and is hidden from assistive technology.
 */

const WIDTH = 3200;
const HEIGHT = 520;
const GROUND = 520;
const CELL_X = 26;
const CELL_Y = 34;

type Roof = "flat" | "step" | "tank" | "mast" | "saw" | "gable";
type Building = readonly [x: number, width: number, height: number, roof: Roof];

const BACK: readonly Building[] = [
  [0, 150, 250, "flat"],
  [190, 120, 330, "step"],
  [360, 170, 210, "flat"],
  [600, 110, 370, "mast"],
  [770, 190, 260, "flat"],
  [1030, 130, 400, "step"],
  [1230, 160, 300, "flat"],
  [1440, 110, 440, "mast"],
  [1600, 170, 340, "step"],
  [1830, 120, 280, "flat"],
  [1990, 150, 410, "flat"],
  [2200, 180, 300, "step"],
  [2430, 120, 380, "mast"],
  [2600, 170, 250, "flat"],
  [2820, 130, 340, "step"],
  [3000, 200, 270, "flat"],
];

const FRONT: readonly Building[] = [
  [40, 182, 170, "saw"],
  [250, 130, 252, "tank"],
  [410, 208, 132, "flat"],
  [650, 130, 286, "step"],
  [812, 156, 184, "gable"],
  [1000, 182, 252, "flat"],
  [1210, 104, 354, "mast"],
  [1342, 182, 150, "saw"],
  [1556, 130, 286, "tank"],
  [1716, 208, 184, "flat"],
  [1950, 130, 320, "flat"],
  [2108, 182, 218, "gable"],
  [2320, 156, 286, "flat"],
  [2506, 208, 150, "saw"],
  [2744, 130, 252, "tank"],
  [2900, 104, 320, "mast"],
  [3030, 156, 184, "flat"],
];

/** The line: along the street, up between two buildings, over a flat roof and down again. */
const LINE =
  "M0 494H395V385H634V494H984V265H1196V494H1701V333H1937V197H2094V494H2305V231H2491V494H3017V333H3200";
/** Joints, where the line leaves the street or changes roofs. */
const JOINTS: readonly (readonly [number, number])[] = [
  [395, 494],
  [634, 385],
  [984, 494],
  [1196, 265],
  [1701, 494],
  [1937, 333],
  [2305, 494],
  [2491, 231],
  [3017, 494],
];

const LIGHTS = [
  "pale",
  "pale",
  "blue",
  "pale",
  "amber",
  "pale",
  "green",
  "pale",
  "orange",
] as const;

/** A fixed, even-looking scatter: the same city on every visit and on server and client. */
function litWindows() {
  const windows: { x: number; y: number; tone: (typeof LIGHTS)[number] }[] = [];
  let seed = 7;
  for (const [x, width, height] of FRONT) {
    const columns = Math.floor(width / CELL_X);
    const rows = Math.floor((height - 48) / CELL_Y);
    for (let i = 0; i < Math.max(2, Math.round((columns * rows) / 7)); i++) {
      seed = (seed * 73 + 41) % 1009;
      const column = seed % columns;
      const row = Math.floor(seed / columns) % Math.max(1, rows);
      const place = { x: x + column * CELL_X + 7, y: GROUND - height + row * CELL_Y + 14 };
      if (windows.some((lit) => lit.x === place.x && lit.y === place.y)) continue;
      windows.push({ ...place, tone: LIGHTS[seed % LIGHTS.length] ?? "pale" });
    }
  }
  return windows;
}
const LIT = litWindows();

function roofPath([x, width, height, roof]: Building): string | null {
  const top = GROUND - height;
  switch (roof) {
    case "flat":
      return null;
    case "step":
      return `M${x + width * 0.22} ${top}v-26h${width * 0.56}v26z`;
    case "mast":
      return `M${x + width / 2 - 2} ${top}v-64h4v64zM${x + width / 2 - 14} ${top}v-10h28v10z`;
    case "tank":
      return `M${x + 26} ${top}v-14h4v14zM${x + 62} ${top}v-14h4v14zM${x + 20} ${top - 14}v-30l26 -12l26 12v30z`;
    case "gable":
      return `M${x} ${top}l${width / 2} -44l${width / 2} 44z`;
    case "saw": {
      const tooth = width / 4;
      return [0, 1, 2, 3].map((i) => `M${x + i * tooth} ${top}v-32l${tooth} 32z`).join("");
    }
  }
}

function Buildings({ list, layer }: { list: readonly Building[]; layer: "back" | "front" }) {
  return (
    <g className={`auth-city-${layer}`}>
      {list.map((building) => {
        const [x, width, height] = building;
        const roof = roofPath(building);
        return (
          <g key={x}>
            <rect x={x} y={GROUND - height} width={width} height={height} />
            {roof && <path d={roof} />}
          </g>
        );
      })}
    </g>
  );
}

export function Skyline() {
  return (
    <svg
      className="auth-city"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
    >
      <Buildings list={BACK} layer="back" />
      <Buildings list={FRONT} layer="front" />
      <g className="auth-city-dark">
        {FRONT.map(([x, width, height]) =>
          Array.from({ length: Math.floor((height - 48) / CELL_Y) }, (_, row) => (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: a floor is its position.
              key={`${x}-${row}`}
              d={`M${x + 7} ${GROUND - height + row * CELL_Y + 22}H${x + width - 7}`}
              strokeDasharray={`12 ${CELL_X - 12}`}
            />
          )),
        )}
      </g>
      <g className="auth-city-lit">
        {LIT.map(({ x, y, tone }) => (
          <rect
            key={`${x}-${y}`}
            data-tone={tone}
            x={x}
            y={y}
            width={12}
            height={16}
            style={{ animationDelay: `${Math.round((x / WIDTH) * 900)}ms` }}
          />
        ))}
      </g>
      <path className="auth-city-line" d={LINE} pathLength={100} />
      <path className="auth-city-flow" d={LINE} pathLength={100} />
      <g className="auth-city-joint">
        {JOINTS.map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r={7} />
        ))}
      </g>
    </svg>
  );
}
