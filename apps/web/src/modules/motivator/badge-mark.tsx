import type { Badge } from "@crm/core/motivator/model";

const MARKS: Record<Badge, string> = {
  star: "⭐",
  rocket: "🚀",
  medal: "🏅",
  trophy: "🏆",
  target: "🎯",
  flame: "🔥",
};
/** The picture of a badge; its name always stands next to it. */
export function BadgeMark({ badge }: { badge: Badge }) {
  return (
    <span aria-hidden className="text-xl">
      {MARKS[badge]}
    </span>
  );
}
