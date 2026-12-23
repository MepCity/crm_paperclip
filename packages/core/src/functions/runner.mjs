// The process one function runs in (ADR 0032). It is started by `sandbox.ts` with Node's permission
// model on and an empty environment, and talks to the application in lines of JSON: the task comes in,
// `log`, `call` and `done` go out. It must not import anything of the application.
import { readSync, writeSync } from "node:fs";

const pause = new Int32Array(new SharedArrayBuffer(4));
/** The pipes may be non-blocking; an empty or full one is tried again a moment later. */
function patiently(work) {
  for (;;) {
    try {
      return work();
    } catch (error) {
      if (error.code !== "EAGAIN") throw error;
      Atomics.wait(pause, 0, 0, 1);
    }
  }
}
function send(message) {
  let rest = Buffer.from(`${JSON.stringify(message)}\n`);
  while (rest.length) rest = rest.subarray(patiently(() => writeSync(1, rest)));
}
let read = [];
function receive() {
  for (;;) {
    const chunk = Buffer.alloc(65_536);
    const size = patiently(() => readSync(0, chunk));
    // The application is gone.
    if (!size) process.exit(0);
    const end = chunk.subarray(0, size).indexOf(10);
    read.push(chunk.subarray(0, end < 0 ? size : end));
    if (end < 0) continue;
    const line = Buffer.concat(read).toString("utf8");
    read = end + 1 < size ? [chunk.subarray(end + 1, size)] : [];
    return JSON.parse(line);
  }
}

// Runs inside the engine, before the function. Only texts cross the border, in both directions.
const LIBRARY = `(function (hostLog, hostCall, limits) {
  "use strict";
  const { parse, stringify } = JSON;
  const slice = Function.prototype.call.bind(String.prototype.slice);
  const { freeze } = Object;
  const Failure = Error;
  const text = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Failure) return value.name + ": " + value.message;
    if (value === null || typeof value !== "object") return String(value);
    try { return stringify(value) ?? String(value); } catch { return String(value); }
  };
  const log = (...values) => {
    let line = "";
    for (let i = 0; i < values.length; i++) line += (i ? " " : "") + slice(text(values[i]), 0, limits.logBytes + 1);
    // As JSON: a plain text would end at its first NUL.
    hostLog(stringify(slice(line, 0, limits.logBytes + 1)));
  };
  const call = (...request) => {
    const answer = parse(hostCall(stringify(request)));
    if (!answer.error) return answer.value;
    const failure = new Failure(answer.error.message);
    failure.name = "CrmError";
    failure.code = answer.error.code;
    if (answer.error.fields) failure.fields = answer.error.fields;
    throw failure;
  };
  const fixed = (name, value) => Object.defineProperty(globalThis, name, { value, enumerable: true });
  fixed("crm", freeze({
    get: (module, id) => call("get", module, id),
    search: (module, query) => call("search", module, query ?? {}),
    create: (module, fields) => call("create", module, fields),
    update: (module, id, fields) => call("update", module, id, fields),
    getVariable: (name) => call("getVariable", name),
    query: (name, params) => call("query", name, params ?? {}),
    invokeUrl: (request) => call("invokeUrl", request ?? {}),
    raiseSignal: (signal) => call("raiseSignal", signal ?? {}),
    setVariable: (name, value) => call("setVariable", name, value ?? null),
  }));
  fixed("log", log);
  fixed("console", freeze({ log, info: log, warn: log, error: log, debug: log }));
  const describe = (error) => {
    try {
      const own = error instanceof Failure;
      return stringify({ error: {
        name: own ? slice(String(error.name), 0, 100) : "",
        message: slice(own ? String(error.message) : text(error), 0, 2000),
        stack: own ? slice(String(error.stack), 0, 4000) : "",
      } });
    } catch { return '{"error":{"name":"","message":"","stack":""}}'; }
  };
  const run = async (main, values, context) => {
    try {
      const deepFreeze = (value) => {
        if (value && typeof value === "object") { freeze(value); Object.values(value).forEach(deepFreeze); }
        return value;
      };
      fixed("context", deepFreeze(parse(context)));
      const value = await main(...parse(values));
      const result = stringify(value === undefined ? null : value) ?? "null";
      return result.length > limits.resultBytes ? '{"tooLong":true}' : '{"value":' + result + "}";
    } catch (error) { return describe(error); }
  };
  return { run, describe };
})`;

const task = receive();
const { limits } = task;
const { newQuickJSWASMModuleFromVariant } = await import(task.engine);
const variant = await import(task.variant);
const engine = await newQuickJSWASMModuleFromVariant(variant.default?.default ?? variant.default);

/** Why the run must end; set once, and every check inside the engine then stops the code. */
let stopped = null;
let waited = 0;
let logged = 0;
let lines = 0;
const started = performance.now();

const runtime = engine.newRuntime();
// `runtime.setMemoryLimit` is not used: in this build it does not hold. `sandbox.ts` limits the
// WebAssembly memory of the process instead.
const memory = engine.getWasmMemory();
const memoryFull = () => memory.buffer.byteLength > 0.8 * limits.memoryBytes;
runtime.setMaxStackSize(limits.stackBytes);
const outOfTime = () => {
  if (!stopped && performance.now() - started - waited > limits.computeMs) stopped = "time_limit";
  return stopped !== null;
};
runtime.setInterruptHandler(outOfTime);
const context = runtime.newContext();

const hostLog = context.newFunction("log", (value) => {
  const line = JSON.parse(context.getString(value));
  logged += Buffer.byteLength(line);
  lines += 1;
  if (logged > limits.logBytes || lines > limits.logLines) stopped ??= "output_limit";
  if (!stopped) send({ log: line });
});
const hostCall = context.newFunction("call", (value) => {
  if (task.checkOnly) stopped ??= "script_error";
  const request = context.getString(value);
  if (Buffer.byteLength(request) > limits.requestBytes) stopped ??= "output_limit";
  if (stopped)
    return context.newString('{"error":{"code":"stopped","message":"The run was stopped."}}');
  const asked = performance.now();
  send({ call: request });
  const answer = receive();
  waited += performance.now() - asked;
  return context.newString(answer);
});

let compiling = true;
function outcome(text) {
  if (stopped) return { failed: stopped };
  const result = JSON.parse(text);
  if (result.tooLong) return { failed: "output_limit" };
  if (!result.error) return { value: result.value };
  const { name, message, stack } = result.error;
  // Without room for an error the engine throws null.
  if (message === "out of memory" || (message === "null" && !stack && memoryFull()))
    return { failed: "memory_limit" };
  if (/^(Maximum call stack size exceeded|stack overflow)$/.test(message))
    return { failed: "depth_limit" };
  // A missing bracket is noticed at the line added after the code.
  const line = Math.min(
    Number(/function\.js:(\d+)/.exec(stack)?.[1]),
    task.code.split("\n").length,
  );
  return {
    failed: name === "SyntaxError" && compiling ? "syntax_error" : "script_error",
    message: name && name !== "Error" ? `${name}: ${message}` : message,
    ...(line ? { line } : {}),
  };
}
/** A text of the engine; its length is asked first, so that a huge one is never copied. */
const textOf = (handle) => {
  const length = context.getNumber(context.getProp(handle, "length"));
  if (!(length <= 4 * limits.resultBytes + 20_000)) return '{"tooLong":true}';
  return context.getString(handle);
};

function execute() {
  const make = context.unwrapResult(context.evalCode(LIBRARY, "library.js"));
  const own = context.unwrapResult(context.evalCode(`(${JSON.stringify(limits)})`));
  const library = context.unwrapResult(
    context.callFunction(make, context.undefined, hostLog, hostCall, own),
  );
  const describe = context.getProp(library, "describe");
  const described = (error) =>
    outcome(textOf(context.unwrapResult(context.callFunction(describe, context.undefined, error))));
  // The code starts on the first line, so line numbers are the ones the author sees.
  const source = `(async function (${task.names.join(", ")}) {${task.code}\n})`;
  const compiled = context.evalCode(source, "function.js", { strict: true });
  if (compiled.error) return described(compiled.error);
  if (stopped || context.typeof(compiled.value) !== "function")
    return { failed: "syntax_error", message: "SyntaxError: unexpected '}'" };
  compiling = false;
  if (task.checkOnly) return { value: null };
  const promise = context.unwrapResult(
    context.callFunction(
      context.getProp(library, "run"),
      context.undefined,
      compiled.value,
      context.newString(task.values),
      context.newString(task.context),
    ),
  );
  for (;;) {
    if (stopped) return { failed: stopped };
    const state = context.getPromiseState(promise);
    if (state.type === "fulfilled") return outcome(textOf(state.value));
    if (state.type === "rejected") return described(state.error);
    if (!runtime.hasPendingJob()) return { failed: memoryFull() ? "memory_limit" : "never_ended" };
    if (outOfTime()) continue;
    const { error } = runtime.executePendingJobs(1);
    if (error && !stopped) return described(error);
  }
}

let done;
try {
  done = execute();
} catch (error) {
  const text = `${error?.message} ${error?.cause?.message ?? ""}`;
  done = {
    failed:
      stopped ??
      (memoryFull() || /out of memory|memory access out of bounds/.test(text)
        ? "memory_limit"
        : /call stack|stack overflow/.test(text)
          ? "depth_limit"
          : "engine_error"),
  };
}
send({ done: { ...done, computeMs: Math.round(performance.now() - started - waited) } });
process.exit(0);
