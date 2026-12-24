import { beforeEach, describe, expect, it, vi } from "vitest";
import { STANDARD } from "@/lib/display/model";

const { session, save, load } = vi.hoisted(() => ({
  session: vi.fn(),
  save: vi.fn(),
  load: vi.fn(),
}));
vi.mock("@crm/core", () => ({ getSession: session }));
vi.mock("@/server/personal-settings/display", () => ({
  saveDisplaySettings: save,
  loadDisplaySettings: load,
}));

import { GET, PUT } from "./route";

const url = "http://localhost/api/personal-settings/display";
const put = (body: string, origin = "http://localhost") =>
  PUT(
    new Request(url, {
      method: "PUT",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body,
    }),
  );
beforeEach(() => {
  session.mockReset().mockResolvedValue({ user: { id: "self" } });
  save.mockReset().mockResolvedValue({ ...STANDARD, mode: "night" });
  load.mockReset().mockResolvedValue(STANDARD);
});

describe("personal display API", () => {
  it("rejects unauthenticated requests and writes from another site", async () => {
    session.mockResolvedValue(null);
    expect((await GET(new Request(url))).status).toBe(401);
    expect((await put('{"mode":"night"}')).status).toBe(401);
    expect((await put('{"mode":"night"}', "http://foreign.test")).status).toBe(403);
    expect(save).not.toHaveBeenCalled();
  });

  it("saves known settings for the person of the session only", async () => {
    for (const body of ["", "[]", "{}", '{"mode":"dusk"}', '{"mode":"night","userId":"x"}'])
      expect((await put(body)).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
    const answer = await put('{"mode":"night"}');
    expect(answer.status).toBe(200);
    expect((await answer.json()).mode).toBe("night");
    expect(save).toHaveBeenCalledExactlyOnceWith("self", { mode: "night" });
  });

  it("hides the reason of a failure", async () => {
    save.mockRejectedValue(new Error("private database detail"));
    const answer = await put('{"mode":"night"}');
    expect(answer.status).toBe(500);
    expect(await answer.json()).toEqual({ code: "SAVE_FAILED" });
  });

  it("reads the person's own settings and disables caching", async () => {
    const answer = await GET(new Request(url));
    expect(await answer.json()).toEqual(STANDARD);
    expect(load).toHaveBeenCalledExactlyOnceWith("self");
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
  });
});
