"use client";

import { formatDateTime } from "@crm/core/format";
import { customIdOf, type SignalView, signalText } from "@crm/core/signals/model";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { signalName, signalService } from "./labels";

const LINK = "text-primary hover:underline";

/** What a signal says below its name: whom it is about, its text, its links and its time. */
export function SignalContent({
  orgSlug,
  signal,
  showRecord = true,
}: {
  orgSlug: string;
  signal: SignalView;
  /** Not on the page of the record itself. */
  showRecord?: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const about = [
    showRecord ? (signal.record.name ?? t("signals.unnamed")) : null,
    signal.cause ? (signal.cause.name ?? t("signals.unnamed")) : null,
  ].filter((name) => name !== null);
  let place = 0;
  return (
    <span className="block text-sm font-normal text-text-muted">
      {signal.custom?.hasIcon && (
        // biome-ignore lint/performance/noImgElement: a small picture from an access-checked route.
        <img
          alt=""
          className="float-right ml-2 size-8 rounded-sm object-contain"
          src={`/crm/v2.2/signals/icons/${customIdOf(signal.source)}?org=${encodeURIComponent(orgSlug)}`}
        />
      )}
      {about.length > 0 && <span className="block break-words">{about.join(" · ")}</span>}
      {signal.subject && (
        <span className="block break-words font-semibold text-text">{signal.subject}</span>
      )}
      {signal.message && (
        <span className="block break-words">
          {signalText(signal.message).map((part) => {
            place += 1;
            if ("lineBreak" in part) return <br key={place} />;
            if (part.bold) return <strong key={place}>{part.text}</strong>;
            return part.italic ? <em key={place}>{part.text}</em> : part.text;
          })}
        </span>
      )}
      <span className="block">
        {signalService(t, signal.source, signal.custom)} · {formatDateTime(signal.raisedAt, format)}
      </span>
    </span>
  );
}

/** Addresses the caller of the API sent along; they open outside this application's page. */
export function SignalLinks({ signal }: { signal: SignalView }) {
  if (!signal.actions.length) return null;
  return (
    <span className="flex flex-wrap gap-3 text-sm">
      {signal.actions.map(({ url, display_name, open_in }) => (
        <a
          key={`${display_name} ${url}`}
          className={LINK}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            if (open_in !== "popup") return;
            event.preventDefault();
            window.open(url, "_blank", "popup,noopener,noreferrer,width=900,height=650");
          }}
        >
          {display_name}
        </a>
      ))}
    </span>
  );
}

export { signalName };
