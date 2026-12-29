import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { afterEach, expect, it, vi } from "vitest";
import { fileAsPerson } from "./api";

const texts = { size: "size", type: "type", link: "link", busy: "busy", failed: "failed" };
const read = (weigh = (_bytes: number) => true) =>
  fileAsPerson("acme", "w1", ["get", "Leads", "5", "9"], undefined, texts, weigh);
const answers = (body: BodyInit | null, init: ResponseInit = {}) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, init)),
  );
afterEach(() => vi.unstubAllGlobals());

/** A body without a length, as a compressed answer has. It ends only when somebody stops it. */
const endless = () => {
  const cancel = vi.fn();
  let sent = 0;
  const pull = (stream: ReadableStreamDefaultController<Uint8Array>) => {
    sent += 1_000_000;
    if (sent > 3 * CLIENT_CODE_LIMITS.fileBytes) return stream.close();
    stream.enqueue(new Uint8Array(1_000_000));
  };
  return { body: new ReadableStream<Uint8Array>({ pull, cancel }), cancel, sent: () => sent };
};

it("gives a file with its name", async () => {
  answers("içerik", {
    headers: {
      "Content-Type": "text/plain",
      "Content-Disposition": "x; filename*=UTF-8''%C5%9E.txt",
    },
  });
  const [answer, bytes] = await read();
  expect(answer).toEqual({ value: { name: "Ş.txt", type: "text/plain" } });
  expect(new TextDecoder().decode(bytes)).toBe("içerik");
});

it("stops reading at the limit when nobody told the length", async () => {
  const { body, cancel, sent } = endless();
  answers(body);
  expect(await read()).toEqual([{ error: { code: "file_too_large", message: "size" } }]);
  expect(cancel).toHaveBeenCalledOnce();
  expect(sent()).toBeLessThan(CLIENT_CODE_LIMITS.fileBytes + 5_000_000);
});

it("stops reading when the widget reads too much at once", async () => {
  const { body, cancel } = endless();
  answers(body);
  let got = 0;
  const weigh = (bytes: number) => {
    got += bytes;
    return got <= 5_000_000;
  };
  expect(await read(weigh)).toEqual([{ error: { code: "busy", message: "busy" } }]);
  expect(cancel).toHaveBeenCalledOnce();
});

it("says why the server gave no file", async () => {
  // The bodies the attachment route answers with.
  const refused = (status: number, code: string) =>
    answers(
      JSON.stringify({ code, details: { fields: {} }, message: "English", status: "error" }),
      {
        status,
      },
    );
  refused(413, "LIMIT_EXCEEDED");
  expect(await read()).toEqual([{ error: { code: "file_too_large", message: "size" } }]);
  refused(409, "INVALID_DATA");
  expect(await read()).toEqual([{ error: { code: "refused", message: "link" } }]);
  refused(500, "INTERNAL_ERROR");
  expect(await read()).toEqual([{ error: { code: "refused", message: "failed" } }]);
});
