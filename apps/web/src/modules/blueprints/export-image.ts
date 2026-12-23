import { COLORS } from "./colors";
import { canvasSize, edgesOf, NODE, type ProcessDraft } from "./draft";

const escapeXml = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
const short = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

/** The canvas as a picture of its own, without anything from the page. */
export function processSvg(draft: ProcessDraft, labels: ReadonlyMap<string, string>): string {
  const { width, height } = canvasSize(draft);
  const text = (x: number, y: number, fill: string, value: string) =>
    `<text x="${x + NODE.width / 2}" y="${y}" fill="${fill}" text-anchor="middle" dominant-baseline="central" font-family="sans-serif" font-size="13">${escapeXml(short(value, 21))}</text>`;
  const lines = edgesOf(draft).map(
    ({ start, end, dashed, arrow }) =>
      `<line x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}" stroke="#566072" stroke-width="1.25"${dashed ? ' stroke-dasharray="5 4"' : ""}${arrow ? ' marker-end="url(#a)"' : ""}/>`,
  );
  const states = draft.states.map(
    ({ value, x, y }) =>
      `<rect x="${x}" y="${y}" width="${NODE.width}" height="${NODE.stateHeight}" rx="6" fill="#fff" stroke="#8a94a6"/>${text(x, y + NODE.stateHeight / 2, "#1c2433", labels.get(value) ?? value)}`,
  );
  const transitions = draft.transitions.map(({ name, color, common, x, y }) => {
    const inset = NODE.width * 0.08;
    const right = x + NODE.width;
    const bottom = y + NODE.transitionHeight;
    return `<path d="M${x + inset} ${y}H${right - inset}L${right} ${bottom}H${x}z" fill="${COLORS[color]}"/>${text(x, y + NODE.transitionHeight / 2, "#fff", common ? `${short(name, 17)} (C)` : name)}`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 10 5 0 10z" fill="#566072"/></marker></defs><rect width="100%" height="100%" fill="#fff"/>${[...lines, ...states, ...transitions].join("")}</svg>`;
}

/** Downloads the canvas as a PNG file. */
export async function saveImage(svg: string, name: string): Promise<void> {
  const picture = new Image();
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await picture.decode();
  const canvas = document.createElement("canvas");
  canvas.width = picture.width * 2;
  canvas.height = picture.height * 2;
  canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = `${name.replace(/[\\/:*?"<>|]/g, " ").trim() || "blueprint"}.png`;
  link.click();
}
