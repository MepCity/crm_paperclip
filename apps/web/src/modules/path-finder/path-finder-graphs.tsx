"use client";

import type { FinderReports } from "@crm/core/path-finder/model";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { COLORS } from "@/modules/blueprints/colors";
import { saveImage } from "@/modules/blueprints/export-image";

const colors = Object.values(COLORS);
const color = (index: number) => colors[index] ?? `hsl(${(index * 137.508) % 360} 62% 39%)`;
const short = (text: string) => (text.length > 23 ? `${text.slice(0, 22)}…` : text);

export function SankeyGraph({ data }: { data: FinderReports }) {
  const t = useUiTranslations();
  const names = new Map(data.states.map((state, index) => [state.id, { ...state, index }]));
  const maximum = Math.max(1, ...data.flows.map(({ count }) => count));
  const sides = ["from", "to"] as const;
  const totalFor = (side: (typeof sides)[number], id: string) =>
    data.flows.reduce((total, flow) => total + (flow[side] === id ? flow.count : 0), 0);
  const largest = Math.max(
    maximum,
    ...data.states.flatMap(({ id }) => sides.map((side) => totalFor(side, id))),
  );
  const scale = 38 / largest;
  const slots = sides.map((side) => {
    let y = 24;
    const nodes = new Map(
      data.states.flatMap(({ id }) => {
        const total = totalFor(side, id);
        if (!total) return [];
        const height = total * scale;
        const top = y;
        y += Math.max(height, 15) + 14;
        return [[id, { top, height, cursor: top }]];
      }),
    );
    return { side, nodes };
  });
  const height = Math.max(
    100,
    ...slots.flatMap(({ nodes }) =>
      [...nodes.values()].map(({ top, height }) => top + Math.max(15, height) + 24),
    ),
  );
  const [left, right] = slots.map(({ nodes }) => nodes);
  return (
    <svg
      role="img"
      aria-label={t("modules.pathFinder.sankey")}
      viewBox={`0 0 880 ${height}`}
      className="h-auto w-full min-w-120"
    >
      {data.flows.map(({ from, to, count }) => {
        const source = left?.get(from);
        const destination = right?.get(to);
        if (!source || !destination) return null;
        const width = count * scale;
        const start = source.cursor;
        const end = destination.cursor;
        source.cursor += width;
        destination.cursor += width;
        return (
          <path
            key={`${from}/${to}`}
            d={`M238 ${start} C430 ${start} 450 ${end} 642 ${end}
            L642 ${end + width} C450 ${end + width} 430 ${start + width} 238 ${start + width} Z`}
            fill={color(names.get(from)?.index ?? 0)}
            fillOpacity="0.58"
            className="hover:fill-opacity-100"
          >
            <title>
              {t("modules.pathFinder.flowLabel", {
                from: names.get(from)?.name ?? from,
                to: names.get(to)?.name ?? to,
                count,
              })}
            </title>
          </path>
        );
      })}
      {slots.map(({ side, nodes }) =>
        [...nodes].map(([id, node]) => (
          <g key={`${side}/${id}`}>
            <rect
              x={side === "from" ? 226 : 642}
              y={node.top}
              width="12"
              height={node.height}
              fill={color(names.get(id)?.index ?? 0)}
            />
            <text
              x={side === "from" ? 218 : 662}
              y={node.top + Math.max(15, node.height) / 2}
              textAnchor={side === "from" ? "end" : "start"}
              dominantBaseline="central"
              fill="currentColor"
              fontSize="13"
            >
              {short(names.get(id)?.name ?? id)}
            </text>
          </g>
        )),
      )}
    </svg>
  );
}

export function JourneyGraph({ data, name }: { data: FinderReports; name: string }) {
  const t = useUiTranslations();
  const arrow = `path-finder-arrow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState("");
  const [focus, setFocus] = useState("");
  const [failed, setFailed] = useState(false);
  const active = focus || hover;
  const positions = new Map(
    data.states.map(({ id }, index) => [
      id,
      {
        x: 38 + (index % 3) * 290,
        y: 44 + Math.floor(index / 3) * 130,
        index,
      },
    ]),
  );
  const height = Math.max(120, Math.ceil(data.states.length / 3) * 130);
  const width = 870;

  async function exportImage() {
    const drawing = svg.current?.cloneNode(true);
    if (!(drawing instanceof SVGSVGElement)) return;
    drawing.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    for (const element of drawing.querySelectorAll("[opacity]")) element.removeAttribute("opacity");
    setFailed(false);
    try {
      await saveImage(new XMLSerializer().serializeToString(drawing), name);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="space-y-2">
      <Button
        variant="secondary"
        isDisabled={!data.states.length}
        onPress={() => void exportImage()}
      >
        {t("modules.pathFinder.exportPng")}
      </Button>
      {failed && (
        <p className="text-danger" role="alert">
          {t("modules.pathFinder.exportFailed")}
        </p>
      )}
      <div className="overflow-x-auto">
        <svg
          ref={svg}
          aria-label={t("modules.pathFinder.journeyReport")}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full min-w-132"
        >
          <defs>
            <marker
              id={arrow}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M0 0 10 5 0 10z" fill="#425775" />
            </marker>
          </defs>
          <rect width={width} height={height} fill="#fff" />
          {data.flows.map(({ from, to, count }) => {
            const a = positions.get(from);
            const b = positions.get(to);
            if (!a || !b) return null;
            const loop = from === to;
            const nearby = a.y === b.y;
            const reverse = a.index > b.index;
            const startX = a.x + (nearby && !reverse ? 166 : 83);
            const startY = a.y + (nearby && !reverse ? 21 : 42);
            const endX = b.x + (nearby && !reverse ? 0 : 83);
            const endY = b.y + (nearby && !reverse ? 21 : 0);
            const midY = (startY + endY) / 2 + (reverse ? 14 : -14);
            const d = loop
              ? `M${a.x + 166} ${a.y + 18} C${a.x + 224} ${a.y - 48} ${a.x + 105} ${a.y - 48} ${a.x + 115} ${a.y}`
              : `M${startX} ${startY} C${startX + 36} ${midY} ${endX - 36} ${midY} ${endX} ${endY}`;
            return (
              <g
                key={`${from}/${to}`}
                opacity={!active || active === from || active === to ? 1 : 0.15}
              >
                <path
                  d={d}
                  fill="none"
                  stroke="#425775"
                  strokeWidth={active ? 2 : 1.4}
                  markerEnd={`url(#${arrow})`}
                />
                <text
                  x={loop ? a.x + 167 : (startX + endX) / 2}
                  y={loop ? a.y - 26 : midY - 3}
                  textAnchor="middle"
                  fill="#283c58"
                  stroke="#fff"
                  strokeWidth="4"
                  paintOrder="stroke"
                  fontSize="13"
                >
                  {count}
                </text>
              </g>
            );
          })}
          {data.states.map(({ id, name }) => {
            const position = positions.get(id);
            if (!position) return null;
            return (
              // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: The image receives focus to highlight connections, like hover.
              <g
                key={id}
                role="img"
                aria-label={name}
                tabIndex={0}
                onMouseEnter={() => setHover(id)}
                onMouseLeave={() => setHover("")}
                onFocus={() => setFocus(id)}
                onBlur={() => setFocus("")}
              >
                <title>{name}</title>
                <rect
                  x={position.x}
                  y={position.y}
                  width="166"
                  height="42"
                  rx="6"
                  fill="#f5f7fc"
                  stroke={color(position.index)}
                  strokeWidth={active === id ? 3 : 1.5}
                />
                <text
                  x={position.x + 83}
                  y={position.y + 21}
                  dominantBaseline="central"
                  textAnchor="middle"
                  fill="#1e3150"
                  fontSize="12"
                >
                  {short(name)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
