import { CLIENT_CODE_LIMITS, type ScriptFailure } from "@crm/core/client-code/model";
import type { ListTypes, WrittenValues } from "@crm/core/records";
import { LastRead } from "@crm/core/records/last-read";
import { z } from "zod";
import { FRAME_SOURCE, WORKER_SOURCE } from "./worker-source";

const text = z.string().max(CLIENT_CODE_LIMITS.textLength);
const name = z.string().min(1).max(CLIENT_CODE_LIMITS.nameLength);
export const changeSchema = z.union([
  z.tuple([z.literal("set"), name, z.unknown()]),
  z.tuple([z.enum(["hide", "require", "lock"]), name, z.boolean()]),
  z.tuple([z.literal("error"), name, text.nullable()]),
  z.tuple([z.literal("message"), z.string().max(20), text]),
]);
export type ScriptChange = z.infer<typeof changeSchema>;

const problem = { message: text, line: z.number().int().positive().nullable() };
const run = z.number().int();
const messageSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready") }),
  z.strictObject({ type: z.literal("bad"), ...problem }),
  z.strictObject({ type: z.literal("stray"), ...problem }),
  z.strictObject({
    type: z.literal("changes"),
    run,
    changes: z.array(changeSchema).max(CLIENT_CODE_LIMITS.changes),
    log: z.array(text).max(200),
  }),
  z.strictObject({
    type: z.literal("call"),
    run,
    id: name,
    request: z.array(z.unknown()).min(1).max(5),
  }),
  z.strictObject({ type: z.literal("ask"), run, id: name, text }),
  z.strictObject({
    type: z.literal("done"),
    run,
    stop: text.nullable(),
    error: z.strictObject(problem).nullable(),
  }),
]);

/** Sentences a script's author reads when the interface refuses something. */
export interface ScriptTexts {
  over: string;
  changes: string;
  calls: string;
  questions: string;
  notHere: string;
  /** A request that got no answer. */
  failed: string;
  /** With `{field}` in it. */
  readOnly: string;
  /** An argument that is not of the documented form. */
  wrong: string;
}
export interface ScriptTask {
  code: string;
  resources: readonly string[];
  texts: ScriptTexts;
}
/** What a script is told about the page, as plain data. */
export interface ScriptSight {
  /** Changes this page can carry out. */
  can: readonly ("set" | "hide" | "require" | "lock" | "error")[];
  info: Readonly<Record<string, unknown>>;
  fields: Readonly<
    Record<
      string,
      {
        label: string;
        type: string;
        value: unknown;
        required: boolean;
        readOnly: boolean;
        options?: readonly string[];
      }
    >
  >;
}
export type CallAnswer =
  // `written` and `types` are for the memory of the page only.
  | { value: unknown; written?: WrittenValues; types?: ListTypes }
  | { error: { code: string; message: string; fields?: Record<string, string[]> } };
export interface ScriptHandlers {
  changes(changes: readonly ScriptChange[]): void;
  call(request: readonly unknown[]): Promise<CallAnswer>;
  ask(question: string): Promise<boolean>;
  log(lines: readonly string[]): void;
}
export type ScriptOutcome =
  | { ok: true; stop: string | null }
  /** `ended`: the script will not run on this page again. */
  | { ok: false; failure: ScriptFailure; ended: boolean };

/** Starts the sandbox and returns the page's end of the only channel to it. */
export type OpenSandbox = (task: object) => { port: MessagePort; close: () => void };

const openFrame: OpenSandbox = (task) => {
  const { port1, port2 } = new MessageChannel();
  const frame = document.createElement("iframe");
  // No other token: with `allow-same-origin` the frame would be a page of ours.
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("allow", "");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.hidden = true;
  frame.dataset.clientScript = "";
  frame.addEventListener(
    "load",
    // The origin of the frame is opaque and has no name that could be asked for here.
    () => frame.contentWindow?.postMessage({ source: WORKER_SOURCE, task }, "*", [port2]),
    { once: true },
  );
  frame.srcdoc = FRAME_SOURCE;
  document.body.append(frame);
  return { port: port1, close: () => frame.remove() };
};

const WINDOW_MS = 10_000;

/**
 * One script in its sandbox. The other side is treated as hostile: each message is measured,
 * counted and parsed, and the first one that does not fit ends the script for good.
 */
export class ScriptFrame {
  private readonly sandbox: ReturnType<OpenSandbox>;
  private readonly ready: Promise<void>;
  private settle: (outcome: ScriptOutcome) => void = () => {};
  private started: () => void = () => {};
  private handlers: ScriptHandlers | null = null;
  private runs = 0;
  private arrivals: number[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private left = 0;
  private since = 0;
  private asking = 0;
  private readonly lastRead = new LastRead();
  /** Why it will not run any more. */
  private dead: ScriptFailure | null = null;

  constructor(
    private readonly task: ScriptTask,
    /** An error nobody waited for, for example a request without `await`. */
    private readonly onStray: (failure: ScriptFailure) => void,
    open: OpenSandbox = openFrame,
    private readonly limits: Readonly<
      Record<keyof typeof CLIENT_CODE_LIMITS, number>
    > = CLIENT_CODE_LIMITS,
  ) {
    const { changes, calls, questions, textLength } = limits;
    this.ready = new Promise((resolve) => {
      this.started = resolve;
    });
    this.sandbox = open({ ...task, limits: { changes, calls, questions, textLength } });
    this.sandbox.port.onmessage = ({ data }) => this.receive(data);
  }

  get ended(): boolean {
    return this.dead !== null;
  }

  /** Runs the script once. Never rejects; ends within the time limit whatever the script does. */
  async fire(sight: ScriptSight, event: object, handlers: ScriptHandlers): Promise<ScriptOutcome> {
    if (this.dead) return { ok: false, failure: this.dead, ended: true };
    const run = ++this.runs;
    const outcome = new Promise<ScriptOutcome>((resolve) => {
      this.settle = resolve;
    });
    this.handlers = handlers;
    this.left = this.limits.eventMs;
    this.asking = 0;
    this.tick();
    await this.ready;
    if (!this.dead)
      this.sandbox.port.postMessage(JSON.stringify({ type: "event", run, page: sight, event }));
    const result = await outcome;
    clearTimeout(this.timer);
    this.handlers = null;
    return result;
  }

  close(): void {
    if (!this.dead) this.end({ reason: "start", message: "", line: null });
  }

  private tick(): void {
    this.since = performance.now();
    this.timer = setTimeout(
      () => this.end({ reason: "time", message: "", line: null }),
      Math.max(0, this.left),
    );
  }
  private pause(): void {
    clearTimeout(this.timer);
    this.left -= performance.now() - this.since;
  }

  private end(failure: ScriptFailure): void {
    if (this.dead) return;
    this.dead = failure;
    clearTimeout(this.timer);
    this.sandbox.port.onmessage = null;
    // Messages still in the queue go with the port.
    this.sandbox.port.close();
    this.sandbox.close();
    this.started();
    this.settle({ ok: false, failure, ended: true });
  }

  private receive(data: unknown): unknown {
    if (this.dead) return;
    const now = performance.now();
    this.arrivals = this.arrivals.filter((at) => now - at < WINDOW_MS);
    this.arrivals.push(now);
    let message: z.infer<typeof messageSchema> | undefined;
    if (
      this.arrivals.length <= this.limits.messages &&
      typeof data === "string" &&
      data.length <= this.limits.messageLength
    )
      try {
        message = messageSchema.safeParse(JSON.parse(data)).data;
      } catch {
        // Not JSON, or nested too deeply to read.
      }
    if (!message) return this.end({ reason: "flood", message: "", line: null });
    if (message.type === "ready") return this.started();
    if (message.type === "bad")
      return this.end({ reason: "syntax", message: message.message, line: message.line });
    if (message.type === "stray")
      return this.onStray({ reason: "error", message: message.message, line: message.line });
    const { handlers } = this;
    if (message.run !== this.runs || !handlers) return;
    switch (message.type) {
      case "changes":
        handlers.changes(message.changes);
        if (message.log.length) handlers.log(message.log);
        return;
      case "call":
        return void this.answer(
          message.run,
          message.id,
          this.lastRead.ask(message.request, handlers.call),
        );
      case "ask": {
        if (this.asking++ === 0) this.pause();
        const answer = handlers.ask(message.text).then((value) => ({ value }));
        void answer.then(() => {
          if (--this.asking === 0 && !this.dead && message.run === this.runs) this.tick();
        });
        return void this.answer(message.run, message.id, answer);
      }
      case "done": {
        const { stop, error } = message;
        this.settle(
          error
            ? { ok: false, failure: { reason: "error", ...error }, ended: false }
            : { ok: true, stop },
        );
      }
    }
  }

  private async answer(run: number, id: string, answer: Promise<CallAnswer>): Promise<void> {
    const body = await answer.catch(
      (): CallAnswer => ({ error: { code: "internal", message: this.task.texts.failed } }),
    );
    if (!this.dead) this.sandbox.port.postMessage(JSON.stringify({ run, id, ...body }));
  }
}
