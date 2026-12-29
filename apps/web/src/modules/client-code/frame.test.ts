import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { MAX_FIELD_API_NAME } from "@crm/core/records";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type OpenSandbox, ScriptFrame, type ScriptHandlers } from "./frame";

const texts = {
  over: "",
  changes: "",
  calls: "",
  questions: "",
  notHere: "",
  readOnly: "",
  wrong: "",
  failed: "Try again",
};
const sight = { can: ["set"], info: {}, fields: {} } as const;

/** The far end of the channel, played by the test. */
function sandbox(limits: Partial<Record<keyof typeof CLIENT_CODE_LIMITS, number>> = {}) {
  const sent: Record<string, unknown>[] = [];
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: (text: string) => sent.push(JSON.parse(text)),
    close: vi.fn(),
  };
  const close = vi.fn();
  const open: OpenSandbox = () => ({ port: port as unknown as MessagePort, close });
  const stray = vi.fn();
  const frame = new ScriptFrame({ code: "", resources: [], texts }, stray, open, {
    ...CLIENT_CODE_LIMITS,
    ...limits,
  });
  const handlers = {
    changes: vi.fn(),
    call: vi.fn(async () => ({ value: 1 })),
    ask: vi.fn(async () => true),
    log: vi.fn(),
  } satisfies ScriptHandlers;
  const say = (message: unknown) => port.onmessage?.({ data: JSON.stringify(message) });
  return {
    frame,
    handlers,
    say,
    raw: (data: unknown) => port.onmessage?.({ data }),
    sent,
    port,
    close,
    stray,
  };
}
const done = { type: "done", run: 1, stop: null, error: null };
afterEach(() => vi.useRealTimers());

describe("the page's side of a script", () => {
  it("runs an event and reports what the script said", async () => {
    const { frame, handlers, say, sent } = sandbox();
    const outcome = frame.fire(sight, { name: "save" }, handlers);
    say({ type: "ready" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    say({ type: "changes", run: 1, changes: [["set", "City", "İzmir"]], log: ["a"] });
    say({ type: "call", run: 1, id: "a", request: ["get", "Leads", "1"] });
    await vi.waitFor(() => expect(sent[1]).toEqual({ run: 1, id: "a", value: 1 }));
    say({ ...done, stop: "No" });
    expect(await outcome).toEqual({ ok: true, stop: "No" });
    expect(handlers.changes).toHaveBeenCalledWith([["set", "City", "İzmir"]]);
    expect(handlers.log).toHaveBeenCalledWith(["a"]);
  });

  it("tells the server what the script read, also in an earlier event", async () => {
    const { frame, handlers, say, sent } = sandbox();
    const call = vi.fn(async (_request: readonly unknown[]) => ({ value: { id: "1", City: "a" } }));
    say({ type: "ready" });
    for (const [index, request] of [
      ["get", "Leads", "1"],
      ["update", "Leads", "1", { City: "b" }],
    ].entries()) {
      const outcome = frame.fire(sight, { name: "save" }, { ...handlers, call });
      const run = index + 1;
      await vi.waitFor(() => expect(sent).toHaveLength(2 * index + 1));
      say({ type: "call", run, id: "a", request });
      await vi.waitFor(() => expect(sent).toHaveLength(2 * index + 2));
      say({ ...done, run });
      await outcome;
    }
    expect(call.mock.calls[1]?.[0][4]).toEqual({ seen: { City: "a" } });
  });

  it("answers in its own words when the server cannot be reached", async () => {
    const { frame, handlers, say, sent } = sandbox();
    handlers.call.mockRejectedValueOnce(new Error("fetch failed"));
    void frame.fire(sight, {}, handlers);
    say({ type: "ready" });
    say({ type: "call", run: 1, id: "a", request: ["get", "Leads", "1"] });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({
      ...{ run: 1, id: "a", error: { code: "internal", message: "Try again" } },
    });
  });

  it("takes field names as long as the system allows", async () => {
    const { frame, handlers, say } = sandbox();
    const name = "F".repeat(MAX_FIELD_API_NAME);
    const outcome = frame.fire(sight, { name: "save" }, handlers);
    say({ type: "ready" });
    say({ type: "changes", run: 1, changes: [["set", name, "a"]], log: [] });
    say(done);
    expect(await outcome).toMatchObject({ ok: true });
    expect(handlers.changes).toHaveBeenCalledWith([["set", name, "a"]]);
  });

  it.each([
    ["not a text", { type: "ready" }],
    ["not JSON", "{"],
    ["too long", JSON.stringify({ type: "x", text: "x".repeat(CLIENT_CODE_LIMITS.messageLength) })],
    ["an unknown kind", '{"type":"eval","code":"1"}'],
    ["an unknown change", '{"type":"changes","run":1,"changes":[["html","a","b"]],"log":[]}'],
    ["more than it may say", '{"type":"ready","extra":1}'],
    ["nested too deeply", `${"[".repeat(100_000)}${"]".repeat(100_000)}`],
  ])("ends a script that sends %s", async (_what, data) => {
    const { frame, handlers, raw, port, close } = sandbox();
    const outcome = frame.fire(sight, {}, handlers);
    raw(data);
    expect(await outcome).toMatchObject({ ok: false, ended: true, failure: { reason: "flood" } });
    expect(port.close).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(await frame.fire(sight, {}, handlers)).toMatchObject({ ok: false, ended: true });
  });

  it("ends a script that sends too much", async () => {
    const { frame, handlers, say } = sandbox({ messages: 20 });
    const outcome = frame.fire(sight, {}, handlers);
    say({ type: "ready" });
    for (let index = 0; index < 20; index++) say({ type: "changes", run: 1, changes: [], log: [] });
    expect(await outcome).toMatchObject({ failure: { reason: "flood" } });
    expect(handlers.changes).toHaveBeenCalledTimes(19);
  });

  it("ends a script that takes too long, but waits while a person is asked", async () => {
    vi.useFakeTimers();
    const { frame, handlers, say } = sandbox();
    let answer: (yes: boolean) => void = () => {};
    handlers.ask.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const ended = vi.fn();
    void frame.fire(sight, {}, handlers).then(ended);
    say({ type: "ready" });
    await vi.advanceTimersByTimeAsync(6_000);
    say({ type: "ask", run: 1, id: "q", text: "Sure?" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ended).not.toHaveBeenCalled();
    answer(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ended).toHaveBeenCalledWith(
      expect.objectContaining({
        ended: true,
        failure: expect.objectContaining({ reason: "time" }),
      }),
    );
  });

  it("does not listen to an event that is over", async () => {
    const { frame, handlers, say } = sandbox();
    const first = frame.fire(sight, {}, handlers);
    say({ type: "ready" });
    say(done);
    await first;
    say({ type: "changes", run: 1, changes: [["hide", "City", true]], log: [] });
    void frame.fire(sight, {}, handlers);
    say({ type: "changes", run: 1, changes: [["hide", "City", true]], log: [] });
    say({ type: "stray", message: "late", line: null });
    expect(handlers.changes).not.toHaveBeenCalled();
  });
});
