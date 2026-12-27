import { expect, it } from "vitest";
import { composeMime } from "./mime";
import { mailSenderName } from "./sender-name";

it("cleans controls and keeps Turkish letters in the encoded From header", () => {
  const name = mailSenderName("  Çözüm\u0000  Ekibi\r\n\t\u202e  ");
  expect(name).toBe("Çözüm Ekibi");
  expect(
    composeMime({
      from: { address: "sender@example.test", name },
      to: [{ address: "recipient@example.test" }],
      subject: "",
    }),
  ).toContain(
    `From: =?UTF-8?B?${Buffer.from("Çözüm Ekibi").toString("base64")}?= <sender@example.test>\r\n`,
  );
});

it("rejects address-shaped labels and bounds names before encoding", () => {
  for (const name of [
    "other@example.test",
    "other <addr>",
    "Example\nBcc: other@example.test",
    "=?UTF-8?B?eEBleGFtcGxlLnRlc3Q=?=",
  ])
    expect(mailSenderName(name)).toBeUndefined();
  expect(mailSenderName("ş".repeat(300))).toBe("ş".repeat(255));
  expect(mailSenderName(" \n ")).toBeUndefined();
});
