import { describe, expect, it } from "vitest";
import { type MailSenderPolicy, senderPolicyFailure } from "./sender-policy";

const available: MailSenderPolicy = {
  canChoose: true,
  defaultAddressId: "support",
  defaultUnavailable: false,
};

describe("sender choice", () => {
  it("lets a writer pick an alternative when choice is on", () => {
    expect(senderPolicyFailure(available, null)).toBeUndefined();
    expect(senderPolicyFailure(available, "sales")).toBeUndefined();
  });

  it("enforces the effective default when choice is off, including a personal fallback", () => {
    const locked = { ...available, canChoose: false };
    expect(senderPolicyFailure(locked, undefined)).toBeUndefined();
    expect(senderPolicyFailure(locked, null)).toBe("sender_choice_disabled");
    expect(senderPolicyFailure(locked, "support")).toBeUndefined();
    expect(senderPolicyFailure({ ...locked, defaultAddressId: null }, "support")).toBe(
      "sender_choice_disabled",
    );
    expect(senderPolicyFailure({ ...locked, defaultAddressId: null }, null)).toBeUndefined();
  });

  it("blocks using an unavailable default while allowing deliberate alternatives when choice is on", () => {
    const unavailable = { ...available, defaultUnavailable: true };
    expect(senderPolicyFailure(unavailable, undefined)).toBe("default_sender_unavailable");
    expect(senderPolicyFailure(unavailable, "support")).toBe("default_sender_unavailable");
    expect(senderPolicyFailure(unavailable, null)).toBeUndefined();
    expect(senderPolicyFailure({ ...unavailable, canChoose: false }, null)).toBe(
      "sender_choice_disabled",
    );
  });

  it("does not reevaluate an unrelated default for a queued choice while choice stays on", () => {
    const unavailable = { ...available, defaultUnavailable: true };
    expect(senderPolicyFailure(unavailable, "sales", true)).toBeUndefined();
    expect(senderPolicyFailure({ ...unavailable, canChoose: false }, "sales", true)).toBe(
      "sender_choice_disabled",
    );
  });
});
