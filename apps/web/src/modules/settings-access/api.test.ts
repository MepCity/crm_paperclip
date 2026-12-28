import { errorText as message, ValidationError } from "@crm/core/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorLocalizer } from "@/lib/api/error-language";
import { encodeError } from "@/lib/api/wire/errors";
import { AccessApiError, createAccessClient } from "./api";
import { errorText } from "./shared";

afterEach(() => vi.restoreAllMocks());

function respond(status: number, body?: unknown) {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), { status }),
  );
}

describe("access client", () => {
  it("sends the organisation header and snake_case bodies", async () => {
    respond(200, { profile: { id: "p1" } });
    await createAccessClient("acme").cloneProfile({ sourceProfileId: "s", name: "Support" });
    const [url, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(url).toBe("/crm/v9/settings/profiles");
    expect({ ...(init?.headers as Record<string, string>) }["X-CRM-ORG"]).toBe("acme");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      source_profile_id: "s",
      name: "Support",
    });
  });

  it("treats 204 as success and maps errors with details", async () => {
    respond(204);
    await expect(createAccessClient("acme").deleteGroup("g1")).resolves.toBeNull();
    const { status, body } = encodeError(
      new ValidationError({
        replacementProfileId: [
          message("chooseReplacementProfile", "Choose a replacement profile."),
        ],
      }),
      errorLocalizer("tr"),
    );
    respond(status, body);
    const error = await createAccessClient("acme")
      .deleteProfile("p", "r")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccessApiError);
    expect(errorText(error)).toBe("İşaretli alanları kontrol edin. Bir yedek profil seçin.");
  });

  it("explains a denied profile", () => {
    expect(errorText(new AccessApiError("x", 403, "permission_denied", {}))).toContain(
      "permission",
    );
  });
});
