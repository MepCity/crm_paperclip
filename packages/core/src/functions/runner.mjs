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
function receive(maxBytes = Infinity) {
  let bytes = read.reduce((sum, chunk) => sum + chunk.length, 0);
  for (;;) {
    const chunk = Buffer.allocUnsafe(65_536);
    const size = patiently(() => readSync(0, chunk));
    // The application is gone.
    if (!size) process.exit(0);
    const end = chunk.subarray(0, size).indexOf(10);
    read.push(chunk.subarray(0, end < 0 ? size : end));
    bytes += end < 0 ? size : end;
    if (bytes > maxBytes) throw new Error("The answer exceeds the pipe limit.");
    if (end < 0) continue;
    const line = Buffer.concat(read).toString("utf8");
    read = end + 1 < size ? [chunk.subarray(end + 1, size)] : [];
    return JSON.parse(line);
  }
}

// Runs inside the engine, before the function. Only texts cross the border, in both directions.
const LIBRARY = `(function (hostLog, hostCall, hostInvoke, resultLimit, logLimit) {
  "use strict";
  const { parse, stringify } = JSON;
  const slice = Function.prototype.call.bind(String.prototype.slice);
  const { freeze } = Object;
  const Failure = Error;
  // The secrets are hidden after this, so a cut is marked: half of one can stand before it.
  const cut = (value, length) => value.length > length ? slice(value, 0, length) + "\\uFDD0" : value;
  const text = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Failure) return value.name + ": " + value.message;
    if (value === null || typeof value !== "object") return String(value);
    try { return stringify(value) ?? String(value); } catch { return String(value); }
  };
  const log = (...values) => {
    let line = "";
    for (let i = 0; i < values.length && line.length <= logLimit; i++)
      line += (i ? " " : "") + slice(text(values[i]), 0, logLimit + 1);
    // As JSON: a plain text would end at its first NUL.
    hostLog(stringify(slice(line, 0, logLimit + 1)));
  };
  const unwrap = (answer) => {
    if (!answer.error) return answer.value;
    const failure = new Failure(answer.error.message);
    failure.name = answer.error.name ?? "CrmError";
    if (answer.error.code) failure.code = answer.error.code;
    if (answer.error.fields) failure.fields = answer.error.fields;
    if (answer.error.stack) failure.stack = answer.error.stack;
    if (answer.error.callee) failure.callee = answer.error.callee;
    throw failure;
  };
  const call = (...request) => unwrap(parse(hostCall(stringify(request))));
  const fixed = (name, value) => Object.defineProperty(globalThis, name, { value, enumerable: true });
  fixed("crm", freeze({
    get: (module, id) => call("get", module, id),
    search: (module, query) => call("search", module, query ?? {}),
    create: (module, fields, options) =>
      options === undefined ? call("create", module, fields) : call("create", module, fields, options),
    update: (module, id, fields, options) =>
      options === undefined ? call("update", module, id, fields) : call("update", module, id, fields, options),
    getVariable: (name) => call("getVariable", name),
    query: (name, params) => call("query", name, params ?? {}),
    invokeUrl: (request) => call("invokeUrl", request ?? {}),
    raiseSignal: (signal) => call("raiseSignal", signal ?? {}),
    setVariable: (name, value) => call("setVariable", name, value ?? null),
    related: (module, id, relatedModule, options) => call("related", module, id, relatedModule, options ?? {}),
    users: () => call("users"),
    call: (apiName, args) => unwrap(parse(hostInvoke(stringify(["call", apiName, args ?? {}])))),
  }));
  fixed("log", log);
  fixed("console", freeze({ log, info: log, warn: log, error: log, debug: log }));
  const describe = (error) => {
    try {
      const own = error instanceof Failure;
      return stringify({ error: {
        name: own ? cut(String(error.name), 100) : "",
        message: cut(own ? String(error.message) : text(error), 2000),
        stack: own ? slice(String(error.stack), 0, 4000) : "",
        ...(own && typeof error.code === "string" ? { code: cut(error.code, 100) } : {}),
        ...(own && typeof error.callee === "string" ? { callee: slice(error.callee, 0, 50) } : {}),
        ...(own && error.name === "CrmError" && error.fields ? { fields: error.fields } : {}),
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
      return result.length > resultLimit ? '{"tooLong":true}' : '{"value":' + result + "}";
    } catch (error) { return describe(error); }
  };
  return { run, describe };
})`;

const task = receive();
const { limits } = task;
const { newQuickJSWASMModuleFromVariant, Scope } = await import(task.engine);
const variant = await import(task.variant);
const engine = await newQuickJSWASMModuleFromVariant(variant.default?.default ?? variant.default);

/** Why the run must end; set once, and every check inside the engine then stops the code. */
let stopped = null;
let waited = 0;
let logged = 0;
let lines = 0;
const started = performance.now();

// `runtime.setMemoryLimit` is not used: in this build it does not hold. `sandbox.ts` limits the
// WebAssembly memory of the process instead.
const memory = engine.getWasmMemory();
const memoryFull = () => memory.buffer.byteLength > 0.8 * limits.memoryBytes;
const outOfTime = () => {
  if (!stopped && performance.now() - started - waited > limits.computeMs) stopped = "time_limit";
  return stopped !== null;
};
function exchange(request, depth) {
  if (task.checkOnly) stopped ??= "script_error";
  if (Buffer.byteLength(request) > limits.requestBytes) stopped ??= "output_limit";
  if (stopped) return '{"error":{"code":"stopped","message":"The run was stopped."}}';
  const asked = performance.now();
  send({ call: request, depth });
  const answer = receive(6 * limits.answerBytes + 16_384);
  waited += performance.now() - asked;
  return answer;
}

function outcome(result) {
  if (stopped) return { failed: stopped };
  if (result.tooLong) return { failed: "output_limit" };
  if (result.failed) return result;
  if (!result.error) return { value: result.value };
  const { name, message, stack } = result.error;
  // Without room for an error the engine throws null.
  if (message === "out of memory" || (message === "null" && !stack && memoryFull()))
    return { failed: "memory_limit" };
  if (/^(Maximum call stack size exceeded|stack overflow)$/.test(message))
    return { failed: "depth_limit" };
  // A missing bracket is noticed at the line added after the code.
  const frame = /(?:callee-([A-Za-z][A-Za-z0-9_]*)|function)\.js:(\d+)/.exec(stack);
  const callee = frame?.[1] ?? result.error.callee;
  const line = callee
    ? Number(frame?.[2])
    : Math.min(Number(frame?.[2]), task.code.split("\n").length);
  return {
    failed: name === "SyntaxError" && result.compiling ? "syntax_error" : "script_error",
    message: [name && name !== "Error" ? name : "", callee, message].filter(Boolean).join(": "),
    ...(line ? { line } : {}),
  };
}
/** A callee has its own globals and promise queue. Its runtime is in the same bounded engine. */
function execute(fn, depth) {
  const scope = new Scope();
  try {
    const runtime = scope.manage(engine.newRuntime());
    runtime.setMaxStackSize(limits.stackBytes);
    runtime.setInterruptHandler(outOfTime);
    const context = scope.manage(runtime.newContext());
    const resultLimit = depth ? limits.answerBytes : limits.resultBytes;
    const unwrap = (result) => scope.manage(context.unwrapResult(result));
    const prop = (object, key) => scope.manage(context.getProp(object, key));
    const string = (value) => scope.manage(context.newString(value));
    const decode = (handle) => {
      // Ask for the length before copying to the host. The extra space covers error information.
      const length = context.getProp(handle, "length").consume((size) => context.getNumber(size));
      if (!(length <= resultLimit + 20_000)) return { tooLong: true };
      const text = context.getString(handle);
      const data = JSON.parse(text);
      if (!data.error && Buffer.byteLength(text) > resultLimit + 10) return { tooLong: true };
      return data;
    };
    const hostLog = scope.manage(
      context.newFunction("log", (value) => {
        const line = JSON.parse(context.getString(value));
        logged += Buffer.byteLength(line);
        lines++;
        if (logged > limits.logBytes || lines > limits.logLines) stopped ??= "output_limit";
        if (!stopped) send({ log: line });
      }),
    );
    const hostCall = scope.manage(
      context.newFunction("call", (value) => context.newString(exchange(context.getString(value)))),
    );
    const hostInvoke = scope.manage(
      context.newFunction("invoke", (value) => {
        const answer = JSON.parse(exchange(context.getString(value), depth + 1));
        if (answer.error) return context.newString(JSON.stringify(answer));
        const callee = answer.value;
        const result = execute({ ...callee, values: JSON.stringify(callee.values) }, depth + 1);
        if (result.error) result.error.callee ??= callee.apiName;
        if (result.failed || result.tooLong) {
          stopped ??= result.tooLong ? "output_limit" : result.failed;
          return context.undefined;
        }
        return context.newString(JSON.stringify(result));
      }),
    );
    const make = unwrap(context.evalCode(LIBRARY, "library.js"));
    const library = unwrap(
      context.callFunction(
        make,
        context.undefined,
        hostLog,
        hostCall,
        hostInvoke,
        scope.manage(context.newNumber(resultLimit)),
        scope.manage(context.newNumber(limits.logBytes)),
      ),
    );
    const describe = prop(library, "describe");
    const described = (error) =>
      decode(unwrap(context.callFunction(describe, context.undefined, scope.manage(error))));
    // The body begins on the first line so reported lines match the saved code.
    const filename = depth ? `callee-${fn.apiName}.js` : "function.js";
    const compiled = context.evalCode(
      `(async function (${fn.names.join(", ")}) {${fn.code}\n})`,
      filename,
      {
        strict: true,
      },
    );
    if (compiled.error) return { ...described(compiled.error), compiling: true };
    const main = scope.manage(compiled.value);
    if (stopped || context.typeof(main) !== "function")
      return { failed: "syntax_error", message: "SyntaxError: unexpected '}'" };
    if (task.checkOnly) return { value: null };
    const promise = unwrap(
      context.callFunction(
        prop(library, "run"),
        context.undefined,
        main,
        string(fn.values),
        string(task.context),
      ),
    );
    for (;;) {
      if (outOfTime()) return { failed: stopped };
      const state = context.getPromiseState(promise);
      if (state.type === "fulfilled") {
        const result = state.value.consume(decode);
        if (result.tooLong) stopped ??= "output_limit";
        return result;
      }
      if (state.type === "rejected") return described(state.error);
      if (!runtime.hasPendingJob()) {
        stopped ??= memoryFull() ? "memory_limit" : "never_ended";
        return { failed: stopped };
      }
      const { error } = runtime.executePendingJobs(1);
      if (error && !stopped) return described(error);
      error?.dispose();
    }
  } finally {
    // The process exits after the root or an interrupted engine. Finished callees free their
    // allocations so repeated calls can use the same engine memory.
    if (depth && !stopped) scope.dispose();
  }
}

let done;
try {
  done = outcome(execute(task, 0));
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
