import { NotFoundError } from "@crm/core/errors";
import { describe, expect, it, vi } from "vitest";
import { createHttpDocumentsPort } from "./http-port";

const row = {
  id: "i1",
  name: "a.pdf",
  kind: "file",
  uploadedBy: "U",
  modifiedBy: "U",
  modifiedAt: "2026-01-01T00:00:00Z",
  createdAt: "2026-01-01T00:00:00Z",
  parentId: "f1",
  level: "view",
  size: 1,
  mediaType: "application/pdf",
  version: 1,
};
const folder = { id: "f1", name: "Team", section: "team", locked: false, level: "admin" };

describe("createHttpDocumentsPort", () => {
  it("maps list responses to port DTOs and builds the request paths", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({
        data: [folder],
      })
      .mockResolvedValueOnce({ data: [row] });
    const port = createHttpDocumentsPort("acme", fetcher);
    expect(await port.listFolders()).toEqual([folder]);
    expect(await port.listItems("f 1", { field: "modifiedAt", direction: "asc" })).toEqual([row]);
    expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
      "/crm/v2.2/documents/folders",
      "/crm/v2.2/documents/folders/f%201/items?sort_by=modifiedAt&sort_order=asc",
    ]);
  });

  it("passes a missing item on as the not-found error", async () => {
    const port = createHttpDocumentsPort("acme", vi.fn().mockRejectedValue(new NotFoundError()));
    await expect(port.getDetails("x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("treats malformed envelopes and DTOs as errors, not as missing", async () => {
    const bad = (value: unknown) =>
      createHttpDocumentsPort("acme", vi.fn().mockResolvedValue(value));
    await expect(bad({ data: [] }).rename("i1", "a")).rejects.toThrow();
    await expect(bad({ data: [row, row] }).rename("i1", "a")).rejects.toThrow();
    const { parentId: _p, ...noParent } = row;
    await expect(bad({ data: [noParent] }).rename("i1", "a")).rejects.toThrow();
    await expect(
      bad({ data: [{ ...row, parentId: 1 }] }).listItems("f1", {
        field: "modifiedAt",
        direction: "asc",
      }),
    ).rejects.toThrow();
    await expect(bad({}).listFolders()).rejects.toThrow();
    await expect(bad(null).listFolders()).rejects.toThrow();
    await expect(bad({ data: [{ id: "f1" }] }).listFolders()).rejects.toThrow();
    await expect(
      bad({ data: [{ ...row, kind: "other" }] }).listItems("f1", {
        field: "modifiedAt",
        direction: "asc",
      }),
    ).rejects.toThrow();
  });
});
