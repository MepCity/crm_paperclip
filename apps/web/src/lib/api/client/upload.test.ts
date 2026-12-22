// @vitest-environment jsdom
import { ConflictError } from "@crm/core/errors";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UnexpectedApiError } from "@/lib/api/wire/errors";
import { uploadFile } from "./upload";

class FakeRequest {
  static last: FakeRequest;
  headers: Record<string, string> = {};
  upload: { onprogress?: (event: unknown) => void } = {};
  status = 0;
  responseText = "";
  onload = () => {};
  onerror = () => {};
  onabort = () => {};
  constructor() {
    FakeRequest.last = this;
  }
  open = vi.fn();
  send = vi.fn();
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  abort() {
    this.onabort();
  }
  answer(status: number, body: string) {
    this.status = status;
    this.responseText = body;
    this.onload();
  }
}

beforeEach(() => vi.stubGlobal("XMLHttpRequest", FakeRequest));
afterEach(() => vi.unstubAllGlobals());
const file = new File(["x"], "Çizim “1”.pdf", { type: "application/pdf" });

it("sends an ASCII-safe name, reports progress and returns the body", async () => {
  const onProgress = vi.fn();
  const result = uploadFile("acme", "/files", file, { onProgress });
  const request = FakeRequest.last;
  expect(request.headers["X-File-Name"]).toBe(encodeURIComponent(file.name));
  expect(request.headers["X-CRM-ORG"]).toBe("acme");
  request.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
  expect(onProgress).toHaveBeenCalledWith(0.25);
  request.answer(200, '{"data":[]}');
  expect(await result).toEqual({ data: [] });
});

it("restores application errors and reports a lost connection or a cancel", async () => {
  const taken = uploadFile("acme", "/files", file);
  FakeRequest.last.answer(
    400,
    JSON.stringify({ code: "DUPLICATE_DATA", details: {}, message: "taken", status: "error" }),
  );
  await expect(taken).rejects.toBeInstanceOf(ConflictError);
  const lost = uploadFile("acme", "/files", file);
  FakeRequest.last.onerror();
  await expect(lost).rejects.toBeInstanceOf(UnexpectedApiError);
  const abort = new AbortController();
  const cancelled = uploadFile("acme", "/files", file, { signal: abort.signal });
  abort.abort();
  await expect(cancelled).rejects.toHaveProperty("name", "AbortError");
});
