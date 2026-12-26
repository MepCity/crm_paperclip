import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { setPriority } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FUNCTION_LIMITS, type FunctionLimits } from "./limits";

/** Why a run ended before its function did. */
export type StopReason =
  | "syntax_error"
  | "script_error"
  | "time_limit"
  | "memory_limit"
  | "depth_limit"
  | "output_limit"
  | "call_limit"
  /** The person it ran for may not run functions any more. */
  | "no_access"
  /** The code waits for a promise nobody will settle. */
  | "never_ended"
  | "interrupted"
  | "engine_error";

export interface CodeTask {
  code: string;
  /** Names of the arguments, already checked to be plain identifiers. */
  names: readonly string[];
  values: readonly unknown[];
  /** What the code finds in `context`. */
  context: Readonly<Record<string, unknown>>;
  /** Zone of `new Date()` inside the code. */
  timeZone: string;
  /** Answers one record request; both sides are JSON texts. Throws `StopRunError` to end the run. */
  call: (request: string, signal: AbortSignal, depth?: number) => Promise<string>;
  /** Only reads the code: nothing in it runs. */
  checkOnly?: boolean;
  signal?: AbortSignal;
  limits?: Partial<FunctionLimits>;
}
type End =
  | { ok: true; value: unknown }
  | { ok: false; reason: StopReason; message?: string; line?: number };
export type CodeOutcome = End & {
  log: string[];
  /** Computing time without waiting for records. */
  computeMs: number;
};
/** Thrown by `call`: the run ends now, whatever the code does about it. */
export class StopRunError extends Error {
  override name = "StopRunError";
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}

const ENGINE = "quickjs-emscripten-core";
const VARIANT = "@jitl/quickjs-ng-wasmfile-release-sync";
/** A running engine answers within this time after a limit; otherwise it is ended from outside. */
const GRACE_MS = 1_000;

interface Files {
  runner: string;
  engine: string;
  variant: string;
  /** Folders the process may read: its own script and the engine. */
  readable: string[];
}
let files: Files | undefined;

/** Finds the script and the engine on disk, also when the application itself is bundled. */
function locate(): Files {
  if (files) return files;
  const candidates = [
    () => fileURLToPath(new URL(/* turbopackIgnore: true */ "./runner.mjs", import.meta.url)),
    () =>
      createRequire(path.join(/* turbopackIgnore: true */ process.cwd(), "package.json")).resolve(
        "@crm/core/functions/runner",
      ),
  ];
  for (const candidate of candidates)
    try {
      const runner = realpathSync(candidate());
      const { resolve } = createRequire(runner);
      const engine = realpathSync(resolve(ENGINE));
      const variant = realpathSync(resolve(VARIANT));
      const types = createRequire(variant).resolve("@jitl/quickjs-ffi-types");
      const home = (file: string) =>
        file.slice(0, file.lastIndexOf(`${path.sep}node_modules${path.sep}`));
      if (!existsSync(runner)) continue;
      files = {
        runner,
        engine: pathToFileURL(engine).href,
        variant: pathToFileURL(variant).href,
        readable: [
          runner,
          ...[engine, variant, realpathSync(types)].map((file) =>
            path.join(home(file), "node_modules"),
          ),
        ],
      };
      return files;
    } catch {
      // The next candidate, for example because this copy of the script lies in a build folder.
    }
  throw new Error("The function runner is not installed.");
}

/** Before this version `--permission` leaves the network open. */
const FIRST_NODE = 25;
export function requireClosedNetwork(version: string = process.versions.node): void {
  if (Number.parseInt(version, 10) < FIRST_NODE)
    throw new Error(`Functions need Node.js ${FIRST_NODE} or newer; this is ${version}.`);
}

/** The command line of the process; its walls are checked by tests. */
export function runnerArguments(memoryBytes: number = FUNCTION_LIMITS.memoryBytes): string[] {
  requireClosedNetwork();
  const { runner, readable } = locate();
  return [
    "--permission",
    ...readable.map((folder) => `--allow-fs-read=${folder}`),
    "--no-warnings",
    // WebAssembly memory is separate from V8's heap, which also holds the JSON messages.
    `--max-old-space-size=${Math.ceil(memoryBytes / 1024 ** 2) + 32}`,
    // The memory of the engine, in pages of 64 KB. The engine's own limit does not hold.
    `--wasm-max-mem-pages=${Math.ceil(memoryBytes / 65_536)}`,
    runner,
  ];
}

/**
 * Runs code nobody here has read, in a process of its own that ends with the run (ADR 0032). The
 * process is treated as hostile: its lines are parsed and counted, and it is killed when it breaks
 * a limit. Never rejects because of the code.
 */
export async function runCode(task: CodeTask): Promise<CodeOutcome> {
  const limits: FunctionLimits = { ...FUNCTION_LIMITS, ...task.limits };
  const { engine, variant } = locate();
  // JSON may escape any byte into six characters, with an envelope around the text.
  const lineLimit = 6 * Math.max(limits.requestBytes, limits.resultBytes, limits.logBytes) + 16_384;
  const log: string[] = [];
  let logged = 0;
  let computeMs = 0;
  if (task.signal?.aborted) return { ok: false, reason: "interrupted", log, computeMs };

  const child = spawn(process.execPath, runnerArguments(limits.memoryBytes), {
    cwd: path.parse(process.cwd()).root,
    env: { TZ: task.timeZone } as Record<string, string> as NodeJS.ProcessEnv,
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  /** The request being answered: a write that has begun is finished before the run is reported. */
  let answering: Promise<void> = Promise.resolve();
  const calls = new AbortController();
  const ended = new Promise<End>((resolve) => {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    let computed = 0;
    let since = performance.now();
    const finish = (result: End) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearTimeout(total);
      task.signal?.removeEventListener("abort", abort);
      calls.abort();
      child.kill("SIGKILL");
      resolve(result);
    };
    const stop = (reason: StopReason) => finish({ ok: false, reason });
    const abort = () => stop("interrupted");
    const total = setTimeout(() => stop("time_limit"), limits.totalMs);
    /** The process checks its computing time itself; this is for one that does not. */
    const watch = () => {
      since = performance.now();
      timer = setTimeout(() => stop("time_limit"), limits.computeMs - computed + GRACE_MS);
    };
    task.signal?.addEventListener("abort", abort, { once: true });
    child.on("error", () => stop("engine_error"));
    child.on("close", () => stop("engine_error"));
    child.stdin.on("error", () => {});
    if (child.pid)
      try {
        setPriority(child.pid, 10);
      } catch {
        // Not allowed here: it runs with the application's own priority.
      }

    const reply = (request: string, depth?: number) => {
      if (pending) return stop("engine_error");
      if (Buffer.byteLength(request) > limits.requestBytes) return stop("output_limit");
      pending = true;
      clearTimeout(timer);
      computed += performance.now() - since;
      answering = task.call(request, calls.signal, depth).then(
        (answer) => {
          pending = false;
          if (over) return;
          child.stdin.write(`${JSON.stringify(answer)}\n`);
          watch();
        },
        (error) => stop(error instanceof StopRunError ? error.reason : "engine_error"),
      );
    };
    const handle = (line: string) => {
      if (line.length > lineLimit) return stop("output_limit");
      const message = JSON.parse(line) as Record<string, unknown>;
      if (typeof message.log === "string") {
        logged += Buffer.byteLength(message.log);
        if (logged > limits.logBytes || log.length >= limits.logLines) return stop("output_limit");
        log.push(message.log);
      } else if (typeof message.call === "string") {
        const { depth } = message;
        if (
          depth !== undefined &&
          (typeof depth !== "number" || !Number.isSafeInteger(depth) || depth < 1)
        )
          return stop("engine_error");
        reply(message.call, depth);
      } else if (message.done && typeof message.done === "object") {
        if (pending) return stop("engine_error");
        const done = message.done as Record<string, unknown>;
        computeMs = Math.max(0, Number(done.computeMs) || 0);
        if (typeof done.failed !== "string") return finish({ ok: true, value: done.value });
        finish({
          ok: false,
          reason: done.failed as StopReason,
          ...(typeof done.message === "string" ? { message: done.message.slice(0, 2_200) } : {}),
          ...(Number.isInteger(done.line) ? { line: done.line as number } : {}),
        });
      } else throw new Error("Unknown message");
    };
    let rest = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      rest += chunk;
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      try {
        for (const line of lines) if (!over) handle(line);
      } catch {
        stop("engine_error");
      }
      if (rest.length > lineLimit) stop("output_limit");
    });
    const { code, names, checkOnly } = task;
    child.stdin.write(
      `${JSON.stringify({
        engine,
        variant,
        code,
        names,
        checkOnly,
        limits,
        values: JSON.stringify(task.values),
        context: JSON.stringify(task.context),
      })}\n`,
    );
    watch();
  });
  const result = await ended;
  await answering;
  return { ...result, log, computeMs };
}
