import {
  ConflictError,
  NotFoundError,
  RecordLockedError,
  UnauthenticatedError,
  ValidationError,
} from "@crm/core/errors";
import { BUSY_RETRY_SECONDS, busyError } from "@crm/core/records/heavy-reads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeError, encodeError, UnexpectedApiError } from "@/lib/api/wire/errors";
import { operationPath, operations } from "@/lib/api/wire/operations";
import {
  apiFetch,
  CRM_ORG_HEADER,
  KEEPALIVE_BODY_LIMIT,
  queryRetryDelay,
  shouldRetryQuery,
} from "./fetch";

const orgSlug = "test-org";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

import { holdUnsavedWork } from "./unsaved-work";

describe("apiFetch", () => {
  it("keeps small writes alive across a reload; reads, uploads and large bodies go as before", async () => {
    const inits: RequestInit[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        inits.push(init);
        return new Response(null, { status: 204 });
      }),
    );
    await apiFetch(orgSlug, "/crm/v2.2/Leads/1", { method: "PUT", body: { data: [{ x: "ü" }] } });
    await apiFetch(orgSlug, "/crm/v2.2/Leads/1", { method: "DELETE" });
    await apiFetch(orgSlug, "/crm/v2.2/Leads/1");
    await apiFetch(orgSlug, "/crm/v2.2/Leads/1", { method: "POST", form: new FormData() });
    // Multi-byte characters count in bytes: this body is just over the limit.
    const large = { text: "ü".repeat(KEEPALIVE_BODY_LIMIT / 2) };
    await apiFetch(orgSlug, "/crm/v2.2/Leads", { method: "POST", body: large });
    expect(inits.map((init) => init.keepalive === true)).toEqual([true, true, false, false, false]);
    expect(inits[4]?.body).toBe(JSON.stringify(large));
  });

  it("sends a write without keepalive while pending keepalive writes would pass the shared cap", async () => {
    const pending: Array<() => void> = [];
    const inits: RequestInit[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((resolve) => {
            inits.push(init);
            pending.push(() => resolve(new Response(null, { status: 204 })));
          }),
      ),
    );
    const half = { text: "a".repeat(KEEPALIVE_BODY_LIMIT / 2) };
    const first = apiFetch(orgSlug, "/a", { method: "PATCH", body: half });
    const second = apiFetch(orgSlug, "/b", { method: "PATCH", body: half });
    expect(inits.map((init) => init.keepalive === true)).toEqual([true, false]);
    for (const finish of pending) finish();
    await Promise.all([first, second]);
    const third = apiFetch(orgSlug, "/c", { method: "PATCH", body: half });
    expect(inits.at(-1)?.keepalive).toBe(true);
    pending.at(-1)?.();
    await third;
  });

  it("sends same-origin credentials, JSON and the organization header", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await apiFetch(orgSlug, "/crm/v9/users");
    expect(fetchMock).toHaveBeenCalledWith(
      "/crm/v9/users",
      expect.objectContaining({
        credentials: "same-origin",
        headers: expect.any(Headers),
      }),
    );
    const call = fetchMock.mock.calls.at(0);
    expect(call).toBeDefined();
    const init = call?.at(1) as unknown as RequestInit;
    const headers = init.headers as Headers;
    expect(headers.get(CRM_ORG_HEADER)).toBe(orgSlug);
    expect(headers.get("Content-Type")).toBeNull();
  });

  it("serializes a JSON body and returns null for 204", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads", { method: "DELETE" })).resolves.toBeNull();
    const fetchMock = vi.fn(async (_url, init) => {
      if (!init) throw new Error("Missing fetch init");
      expect(init.body).toBe(JSON.stringify({ filters: { field: "x" } }));
      expect((init.headers as Headers).get("Content-Type")).toBe("application/json");
      return new Response(JSON.stringify({ count: 1 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await apiFetch(orgSlug, operationPath(operations.count, { module: "Leads" }), {
      method: "POST",
      body: { filters: { field: "x" } },
    });
  });

  it("throws decoded AppError subclasses with field errors", async () => {
    const validation = new ValidationError({ Company: ["Required."] });
    const encoded = encodeError(validation);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(encoded.body), { status: encoded.status })),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toBeInstanceOf(ValidationError);
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toMatchObject({
      fieldErrors: { Company: ["Required."] },
    });

    const notFound = new NotFoundError();
    const notFoundBody = encodeError(notFound);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(notFoundBody.body), {
            status: notFoundBody.status,
          }),
      ),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads/missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const conflict = new ConflictError("Duplicate.");
    const conflictBody = encodeError(conflict);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(conflictBody.body), {
            status: conflictBody.status,
          }),
      ),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toBeInstanceOf(ConflictError);
  });

  it("decodes RECORD_LOCKED through the general application error path", async () => {
    const message = "Cannot update record that is not approved yet";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: "RECORD_LOCKED",
              details: {},
              message,
              status: "error",
            }),
            { status: 400 },
          ),
      ),
    );
    const request = apiFetch(orgSlug, "/crm/v2.2/Leads/locked", {
      method: "PUT",
      body: { data: [{ Company: "Rejected" }] },
    });
    await expect(request).rejects.toBeInstanceOf(RecordLockedError);
    await expect(request).rejects.toMatchObject({ code: "record_locked", message });
  });

  it("throws UnexpectedApiError for non-JSON error bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>error</html>", { status: 500 })),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toBeInstanceOf(UnexpectedApiError);
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.not.toBeInstanceOf(SyntaxError);
  });

  it("throws UnexpectedApiError with HTTP status for non-JSON success bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>", { status: 200 })),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toMatchObject({
      status: 200,
    });
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toBeInstanceOf(UnexpectedApiError);
  });

  it("redirects to sign-in on 401 without a JSON body", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", {
      location: {
        pathname: "/crm/acme/Leads",
        search: "",
        assign,
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 401 })),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toBeInstanceOf(UnexpectedApiError);
    expect(assign).toHaveBeenCalledWith("/sign-in?next=%2Fcrm%2Facme%2FLeads");
  });

  it("redirects to sign-in on 401", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", {
      location: {
        pathname: "/crm/acme/Leads",
        search: "?page=2",
        assign,
      },
    });
    const encoded = encodeError(new UnauthenticatedError());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(encoded.body), { status: encoded.status })),
    );
    await expect(apiFetch(orgSlug, "/crm/v2.2/Leads")).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(assign).toHaveBeenCalledWith("/sign-in?next=%2Fcrm%2Facme%2FLeads%3Fpage%3D2");
  });

  it("keeps a write's page on 401 so a half-filled form is not lost", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", {
      location: { pathname: "/crm/acme/tab/Leads/create", search: "", assign },
    });
    const encoded = encodeError(new UnauthenticatedError());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(encoded.body), { status: encoded.status })),
    );
    await expect(
      apiFetch(orgSlug, "/crm/v2.2/Leads", { method: "POST", body: { data: [] } }),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ["a read while typed work is on the page", {}, true, false],
    ["a background poll", { background: true }, false, false],
    ["a read sent as POST", { method: "POST", read: true }, false, true],
  ] as const)("on 401, %s", async (_name, options, typed, leaves) => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/crm/acme/tab/Leads", search: "", assign } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 401 })),
    );
    const release = holdUnsavedWork(() => typed);
    try {
      await expect(apiFetch(orgSlug, "/crm/v2.2/Leads", options)).rejects.toThrow();
    } finally {
      release();
    }
    expect(assign).toHaveBeenCalledTimes(leaves ? 1 : 0);
  });

  it("propagates fetch abort", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const error = new DOMException("Aborted", "AbortError");
        throw error;
      }),
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      apiFetch(orgSlug, "/crm/v9/users", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("shouldRetryQuery", () => {
  it("does not retry AppError failures", () => {
    expect(shouldRetryQuery(0, new ValidationError({ x: ["y"] }))).toBe(false);
    expect(shouldRetryQuery(0, new Error("network"))).toBe(true);
    expect(shouldRetryQuery(3, new Error("network"))).toBe(false);
  });

  it("does not retry unreadable client responses", () => {
    expect(shouldRetryQuery(0, new UnexpectedApiError(401))).toBe(false);
    expect(shouldRetryQuery(0, new UnexpectedApiError(200))).toBe(false);
    expect(shouldRetryQuery(0, new UnexpectedApiError(404))).toBe(false);
  });

  it.each([500, 502, 503])("retries unreadable %s responses up to three times", (status) => {
    expect(shouldRetryQuery(0, new UnexpectedApiError(status))).toBe(true);
    expect(shouldRetryQuery(2, new UnexpectedApiError(status))).toBe(true);
    expect(shouldRetryQuery(3, new UnexpectedApiError(status))).toBe(false);
  });
});

describe("bodyless success", () => {
  it.each([200, 201, 202])("rejects a bodyless %s response", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status })),
    );
    await expect(apiFetch("test", "/crm/v2.2/Leads")).rejects.toBeInstanceOf(UnexpectedApiError);
  });
});

describe("asking again", () => {
  const busy = decodeError(503, encodeError(busyError()).body);

  it("asks a busy server once more, after the time it named and not all at once", () => {
    expect([0, 1].map((count) => shouldRetryQuery(count, busy))).toEqual([true, false]);
    const random = vi.spyOn(Math, "random");
    random.mockReturnValueOnce(0).mockReturnValueOnce(1);
    expect(queryRetryDelay(0, busy)).toBe(BUSY_RETRY_SECONDS * 1000);
    expect(queryRetryDelay(0, busy)).toBe(BUSY_RETRY_SECONDS * 1500);
  });

  it("treats other failures as before", () => {
    const broken = new UnexpectedApiError(500);
    expect([0, 2, 3].map((count) => shouldRetryQuery(count, broken))).toEqual([true, true, false]);
    expect([0, 1, 9].map((count) => queryRetryDelay(count, broken))).toEqual([1000, 2000, 30_000]);
  });
});
