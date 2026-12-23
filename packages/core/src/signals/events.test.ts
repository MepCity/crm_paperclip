import { expect, it } from "vitest";
import type { RecordWriteEvent } from "../records/write-observer";
import { signalsOfWrite } from "./events";
import { namespaceOf, raisedSignalSchema, signalText } from "./model";

const write = (
  module: string,
  kind: string,
  fields: Record<string, unknown>,
  before?: Record<string, unknown>,
) =>
  ({
    eventId: "e1",
    module,
    kind,
    record: { id: "1", fields },
    ...(before ? { previous: { id: "1", fields: before } } : {}),
  }) as unknown as RecordWriteEvent;
const sources = (event: RecordWriteEvent) => signalsOfWrite(event).map(({ source }) => source);

it("tells a missed call once, also when an older call becomes one", () => {
  expect(sources(write("Calls", "create", { Call_Type: "Missed" }))).toEqual(["call_missed"]);
  expect(sources(write("Calls", "create", { Call_Type: "Inbound" }))).toEqual([]);
  const missed = { Call_Type: "Missed" };
  expect(sources(write("Calls", "update", missed, { Call_Type: "Inbound" }))).toEqual([
    "call_missed",
  ]);
  expect(sources(write("Calls", "update", missed, missed))).toEqual([]);
});

it("names the person of a call, or the call itself when nobody is linked", () => {
  const [linked] = signalsOfWrite(
    write("Calls", "create", { Call_Type: "Missed", Who_Id: { module: "Contacts", id: "9" } }),
  );
  expect(linked).toMatchObject({
    record: { module: "Contacts", id: "9" },
    cause: { module: "Calls", id: "1" },
  });
  const [alone] = signalsOfWrite(write("Calls", "create", { Call_Type: "Missed" }));
  expect(alone?.record).toEqual({ module: "Calls", id: "1" });
});

it("makes a name for code from Turkish texts", () => {
  expect(namespaceOf("Mağaza", "Sipariş VERDİ ısrarla")).toBe("magaza.siparis_verdi_israrla");
  expect(namespaceOf("***", "???")).toBe("service.signal");
});

it("reads bold, italic and line breaks of a message and nothing else", () => {
  expect(signalText("a *b* ^c^~br~<b>d</b> 2*3")).toEqual([
    { text: "a " },
    { text: "b", bold: true },
    { text: " " },
    { text: "c", italic: true },
    { lineBreak: true },
    { text: "<b>d</b> 2*3" },
  ]);
});

it("takes only web addresses as links", () => {
  const signal = (url: string) =>
    raisedSignalSchema.safeParse({
      signal_namespace: "a.b",
      subject: "x",
      id: "1",
      actions: [{ type: "link", open_in: "tab", display_name: "Open", url }],
    }).success;
  expect(signal("https://example.com/a")).toBe(true);
  for (const url of ["javascript:alert(1)", "data:text/html,x", "/crm", "file:///etc/passwd"])
    expect(signal(url)).toBe(false);
});
