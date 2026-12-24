const SVG = "http://www.w3.org/2000/svg";
/** No browser draws a canvas that is longer than this on one side. */
const LONGEST = 16_000;

/** The rules of the page; those of other sites cannot be read and are not needed. */
function pageStyles(): string {
  return [...document.styleSheets]
    .flatMap((sheet) => {
      try {
        return [...sheet.cssRules].map(({ cssText }) => cssText);
      } catch {
        return [];
      }
    })
    .join("\n");
}

/** Draws one card as it looks on the page, with all of a table that scrolls and without buttons. */
export async function drawCard(card: HTMLElement): Promise<HTMLCanvasElement> {
  const { width } = card.getBoundingClientRect();
  const body = getComputedStyle(document.body);
  const copy = card.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[class*="print:hidden"]')) hidden.remove();
  Object.assign(copy.style, { height: "auto", width: `${width}px`, gridRow: "auto" });
  const holder = document.createElement("div");
  Object.assign(holder.style, {
    position: "absolute",
    left: "-99999px",
    top: "0",
    width: `${width}px`,
    font: body.font,
    color: body.color,
  });
  holder.inert = true;
  holder.append(copy);
  document.body.append(holder);
  // What scrolled is shown in full, down to the last row.
  for (const part of copy.querySelectorAll<HTMLElement>("*"))
    if (/auto|scroll/.test(getComputedStyle(part).overflowY))
      Object.assign(part.style, { overflow: "visible", flex: "none", maxHeight: "none" });
  const height = Math.ceil(holder.getBoundingClientRect().height);
  holder.remove();
  for (const name of ["position", "left", "top"]) holder.style.removeProperty(name);

  const drawing = document.createElementNS(SVG, "svg");
  for (const { name, value } of document.documentElement.attributes)
    if (name === "class" || name === "lang" || name.startsWith("data-"))
      drawing.setAttribute(name, value);
  drawing.setAttribute("width", String(width));
  drawing.setAttribute("height", String(height));
  drawing.style.fontSize = getComputedStyle(document.documentElement).fontSize;
  const styles = document.createElementNS(SVG, "style");
  styles.textContent = pageStyles();
  const frame = document.createElementNS(SVG, "foreignObject");
  frame.setAttribute("width", "100%");
  frame.setAttribute("height", "100%");
  frame.append(holder);
  drawing.append(styles, frame);

  const picture = new Image();
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(drawing))}`;
  await picture.decode();
  const scale = Math.min(2, LONGEST / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A document with one page that is as large as the picture on it. */
export function pdfOfJpeg(jpeg: Uint8Array, pixels: { width: number; height: number }): Blob {
  const { width, height } = pixels;
  // Two pixels were drawn for each one on the page, and a point is four thirds of a pixel.
  const [across, down] = [width, height].map((side) => ((side * 3) / 8).toFixed(2));
  const place = `q ${across} 0 0 ${down} 0 0 cm /I Do Q`;
  const objects: (string | Uint8Array)[][] = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${across} ${down}] /Contents 4 0 R /Resources << /XObject << /I 5 0 R >> >> >>`,
    ],
    [`<< /Length ${place.length} >>\nstream\n${place}\nendstream`],
    [
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      jpeg,
      "\nendstream",
    ],
  ];
  const parts: (string | Uint8Array)[] = ["%PDF-1.4\n"];
  const size = () => parts.reduce((sum, part) => sum + part.length, 0);
  const starts = objects.map((object, index) => {
    const start = size();
    parts.push(`${index + 1} 0 obj\n`, ...object, "\nendobj\n");
    return start;
  });
  const table = size();
  parts.push(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`,
  );
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

const blobOf = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Empty picture"))),
      type,
      0.92,
    ),
  );

export async function cardFile(card: HTMLElement, kind: "png" | "pdf"): Promise<Blob> {
  const canvas = await drawCard(card);
  if (kind === "png") return blobOf(canvas, "image/png");
  const jpeg = await blobOf(canvas, "image/jpeg");
  return pdfOfJpeg(new Uint8Array(await jpeg.arrayBuffer()), canvas);
}
