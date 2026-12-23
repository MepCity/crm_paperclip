import type { ForecastResult } from "./port";
import { reasons } from "./use-forecast-action";

export function Refusal({
  failure,
}: {
  failure: Extract<ForecastResult, { status: "error" }> | null;
}) {
  if (!failure) return null;
  return (
    <div role="alert" className="text-sm text-danger">
      {reasons(failure).map((text) => (
        <p key={text}>{text}</p>
      ))}
    </div>
  );
}
