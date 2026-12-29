"use client";

import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import type { FieldValue } from "@crm/core/records";
import { LastRead } from "@crm/core/records/last-read";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { callAsPerson, type FileRequest, fetchWidgetFrame, fileAsPerson } from "./api";
import type { CallAnswer } from "./frame";
import { readMail, WidgetMailContext } from "./widget-mail";
import { widgetShell } from "./widget-shell";

const TONES = ["info", "success", "warning", "danger"] as const;
const HEIGHT = { least: 80, most: 2_000, first: 320 };
const WINDOW_MS = 10_000;
/** Requests of one widget the server has not answered yet. */
const OPEN_CALLS = 20;

/** Places on the page of a record itself: not in a form or a wizard that is open over it. */
const ON_RECORD_PAGE: readonly WidgetPlace["kind"][] = ["related_list", "button"];

const name = z.string().min(1).max(CLIENT_CODE_LIMITS.nameLength);
const callSchema = z.array(z.unknown()).min(1).max(5);
const about = z.strictObject({ name: z.string().min(1).max(255), type: z.string().max(200) });
const fileSchema: z.ZodType<FileRequest> = z.union([
  z.tuple([z.literal("attach"), name, name, about]),
  z.tuple([
    z.literal("upload"),
    name,
    z.string().min(1).max(CLIENT_CODE_LIMITS.fieldPathLength),
    about,
  ]),
  z.tuple([z.literal("get"), name, name, name]),
]);
const messageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.enum(["call", "file", "mail"]),
    id: z.string().min(1).max(40),
    // What is wrong in here is an answer to this one request and ends nothing.
    request: z.array(z.unknown()),
  }),
  z.strictObject({
    type: z.literal("message"),
    text: z.string().max(CLIENT_CODE_LIMITS.textLength),
    tone: z.string().max(20),
  }),
  z.strictObject({ type: z.literal("resize"), height: z.number() }),
  z.strictObject({ type: z.literal("close"), changed: z.boolean() }),
  z.strictObject({
    type: z.literal("form"),
    values: z.record(name, z.json()).refine((values) => Object.keys(values).length <= 50),
  }),
]);
export type WidgetMessage = z.infer<typeof messageSchema> & { bytes?: ArrayBuffer };

/** What came through a channel may have been made in another realm; a copy cannot carry a false tag. */
const isBuffer = (value: unknown): value is ArrayBuffer =>
  Object.prototype.toString.call(value) === "[object ArrayBuffer]";

/**
 * Reads what a widget sends: a text, or a text and the bytes of the files it speaks of. Null for the
 * first message that breaks the rules.
 */
export function widgetReader(now: () => number = () => performance.now()) {
  let arrivals: { at: number; size: number }[] = [];
  return (data: unknown): WidgetMessage | null => {
    const at = now();
    // The length comes first: a list can claim billions of places.
    if (Array.isArray(data) && data.length !== 1 && data.length !== 2) return null;
    const [text, bytes]: unknown[] = Array.isArray(data) ? data : [data];
    const file = isBuffer(bytes) ? bytes : undefined;
    arrivals = arrivals.filter((one) => at - one.at < WINDOW_MS);
    arrivals.push({ at, size: file?.byteLength ?? 0 });
    if (
      arrivals.length > CLIENT_CODE_LIMITS.messages ||
      arrivals.reduce((sum, { size }) => sum + size, 0) > CLIENT_CODE_LIMITS.fileBytesAtOnce ||
      typeof text !== "string" ||
      text.length > CLIENT_CODE_LIMITS.messageLength ||
      bytes !== file
    )
      return null;
    try {
      const message = messageSchema.safeParse(JSON.parse(text)).data;
      if (!message || !file) return message ?? null;
      return message.type === "mail" || (message.type === "file" && message.request[0] !== "get")
        ? { ...message, bytes: file }
        : null;
    } catch {
      return null;
    }
  };
}

export interface WidgetPlace {
  kind: "web_tab" | "related_list" | "button" | "home" | "wizard" | "blueprint";
  module?: string;
  recordId?: string;
  values?: Readonly<Record<string, FieldValue>>;
  fields?: readonly string[];
}

/**
 * A widget in its frame (ADR 0034). The frame gets one channel when it has loaded; what comes
 * through is measured and checked, and records are asked for as the person who looks.
 */
export function WidgetFrame({
  orgSlug,
  widgetId,
  place,
  language,
  fill = false,
  onClose,
  onFormValues,
}: {
  orgSlug: string;
  widgetId: string;
  place: WidgetPlace;
  language: string;
  /** Takes the height of its box instead of the one the widget asks for. */
  fill?: boolean;
  onClose?: () => void;
  onFormValues?: (values: Readonly<Record<string, FieldValue>>) => void;
}) {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const [round, setRound] = useState(0);
  const [height, setHeight] = useState(HEIGHT.first);
  const [notice, setNotice] = useState<{ tone: (typeof TONES)[number]; text: string } | null>(null);
  const [ended, setEnded] = useState<MessageKey | null>(null);
  const port = useRef<MessagePort | null>(null);
  const loads = useRef(0);
  const openMail = useContext(WidgetMailContext);
  const actions = useRef({ onFormValues, onClose, openMail });
  useEffect(() => {
    actions.current = { onFormValues, onClose, openMail };
  }, [onFormValues, onClose, openMail]);
  useEffect(() => {
    if (place.kind === "wizard")
      port.current?.postMessage(JSON.stringify({ type: "values", values: place.values ?? {} }));
  }, [place.kind, place.values]);
  const query = useQuery({
    queryKey: ["widget-frame", orgSlug, widgetId, round],
    queryFn: () => fetchWidgetFrame(orgSlug, widgetId),
    retry: false,
    // The address ends after an hour; an open frame is not moved to a new one.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  const cut = useCallback((why: MessageKey | null) => {
    if (port.current) {
      port.current.onmessage = null;
      port.current.close();
      port.current = null;
    }
    if (why) setEnded(why);
  }, []);
  useEffect(() => () => cut(null), [cut]);

  const connect = (outer: HTMLIFrameElement, address: string, internal: boolean) => {
    const frame = internal ? outer.contentDocument?.querySelector("iframe") : outer;
    if (!frame) return cut("clientCode.widgets.moved");
    // The page around a packed widget stays; the frame inside tells when it moves on.
    if (internal && loads.current === 0)
      frame.addEventListener("load", () => connect(outer, address, internal));
    // The frame went somewhere else: whatever is there now was not given this channel.
    if (++loads.current > 1) return cut("clientCode.widgets.moved");
    const { port1, port2 } = new MessageChannel();
    port.current = port1;
    const read = widgetReader();
    const lastRead = new LastRead();
    let open = 0;
    /** Bytes of files that were read and not handed over yet. */
    let reading = 0;
    const answer = (body: object, bytes?: ArrayBuffer) => {
      if (port.current !== port1) return;
      const text = JSON.stringify(body);
      if (bytes) port1.postMessage([text, bytes], [bytes]);
      else port1.postMessage(text);
    };
    port1.onmessage = ({ data }) => {
      const message = read(data);
      if (!message) return cut("clientCode.widgets.flood");
      switch (message.type) {
        case "call":
        case "file":
        case "mail": {
          const { id } = message;
          if (open >= OPEN_CALLS)
            return answer({
              id,
              error: { code: "busy", message: t("clientCode.widgets.busy") },
            });
          let weight = 0;
          const weigh = (bytes: number) => {
            weight += bytes;
            reading += bytes;
            return reading <= CLIENT_CODE_LIMITS.fileBytesAtOnce;
          };
          const write = async (): Promise<readonly [CallAnswer]> => {
            const { openMail } = actions.current;
            const mail = readMail(message.request, message.bytes);
            const refused =
              "code" in mail
                ? mail
                : openMail && ON_RECORD_PAGE.includes(place.kind)
                  ? await openMail(mail)
                  : { code: "not_here", text: "clientCode.widgets.mail.notHere" as const };
            return [
              refused
                ? {
                    error: {
                      code: refused.code,
                      message: t(refused.text, { max: CLIENT_CODE_LIMITS.fileBytes / 1_000_000 }),
                    },
                  }
                : { value: null },
            ];
          };
          const ask = () => {
            if (message.type === "mail") return write();
            if (message.type === "call") {
              const request = callSchema.safeParse(message.request).data;
              return (
                request &&
                lastRead
                  .ask(request, (asked) =>
                    callAsPerson(orgSlug, { kind: "widget", id: widgetId }, asked),
                  )
                  .then((result) => [result] as const)
              );
            }
            const request = fileSchema.safeParse(message.request).data;
            const texts = {
              size: t("recordUi.files.tooLarge", { max: CLIENT_CODE_LIMITS.fileBytes / 1_000_000 }),
              type: t("recordUi.attachments.unsupportedType"),
              link: t("clientCode.widgets.link"),
              busy: t("clientCode.widgets.busy"),
              failed: t("recordUi.files.failed"),
            };
            return request && fileAsPerson(orgSlug, widgetId, request, message.bytes, texts, weigh);
          };
          const asked = ask();
          if (!asked)
            return answer({
              id,
              error: { code: "invalid_request", message: t("clientCode.widgets.request") },
            });
          open++;
          const broken = [
            { error: { code: "internal", message: t("clientCode.texts.failed") } },
          ] satisfies Awaited<typeof asked>;
          void asked
            .catch(() => broken)
            .then(([result, bytes]: Awaited<typeof asked>) => {
              open--;
              reading -= weight;
              answer({ id, ...result }, bytes);
            });
          return;
        }
        case "message":
          return setNotice(
            message.text.trim()
              ? {
                  text: message.text,
                  tone: TONES.find((tone) => tone === message.tone) ?? "info",
                }
              : null,
          );
        case "resize":
          return setHeight(
            Math.round(Math.min(HEIGHT.most, Math.max(HEIGHT.least, message.height || 0))),
          );
        case "form":
          if (place.kind === "blueprint") actions.current.onFormValues?.(message.values);
          return;
        case "close":
          // The widget stays as it is: a new address would open it once more.
          if (message.changed)
            void queryClient.invalidateQueries({
              predicate: ({ queryKey }) => queryKey[0] !== "widget-frame",
            });
          actions.current.onClose?.();
      }
    };
    frame.contentWindow?.postMessage(
      "crm-widget",
      // Without an origin there is no name to ask for; an outside page has one.
      internal ? "*" : new URL(address).origin,
      [port2],
    );
    answer({ type: "page", page: { ...place, language } });
  };

  const again = () => {
    cut(null);
    loads.current = 0;
    setEnded(null);
    setNotice(null);
    setRound((count) => count + 1);
  };
  const reload = (
    <Button variant="secondary" size="sm" onPress={again}>
      {t("clientCode.widgets.reload")}
    </Button>
  );
  if (query.isError)
    return (
      <Alert variant="warning">
        {t("clientCode.widgets.unavailable")} {reload}
      </Alert>
    );
  if (!query.data)
    return (
      <p role="status" className="text-md text-text-muted">
        {t("clientCode.widgets.loading")}
      </p>
    );
  const { name, address, sandbox, internal } = query.data;
  const title = t("clientCode.widgets.frame", { name });
  if (ended)
    return (
      <Alert variant="warning" title={name}>
        {t(ended)} {reload}
      </Alert>
    );
  return (
    <div className={fill ? "flex min-h-0 grow flex-col gap-2" : "space-y-2"}>
      {!internal && (
        <p className="text-sm text-text-muted">
          {t("clientCode.widgets.outside", { host: new URL(address).host })}
        </p>
      )}
      {notice && (
        <Alert variant={notice.tone} title={name}>
          <span className="whitespace-pre-wrap break-words">{notice.text}</span>{" "}
          <Button variant="ghost" size="sm" onPress={() => setNotice(null)}>
            {t("clientCode.dismiss")}
          </Button>
        </Alert>
      )}
      <iframe
        key={address}
        title={title}
        {...(internal
          ? { srcDoc: widgetShell(address, sandbox, title, language) }
          : { src: address, sandbox })}
        referrerPolicy="no-referrer"
        allow=""
        loading="eager"
        onLoad={(event) => connect(event.currentTarget, address, internal)}
        style={fill ? undefined : { height }}
        className={`w-full rounded-md border border-border bg-white ${fill ? "min-h-0 grow" : ""}`}
      />
    </div>
  );
}
