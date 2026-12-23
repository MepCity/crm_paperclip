import { expect, test } from "vitest";
import { actorName } from "@/i18n/access-names";
import { translator } from "@/i18n/catalogs";
import { approvalComment } from "./comment";

test("notes the server wrote read in the reader's language, typed comments stay", () => {
  const tr = translator("tr");
  const note = "resolution_error: No approver could be resolved for step 2.";
  expect(approvalComment(note, tr)).toBe("2. adım için onaylayacak kimse bulunamadı.");
  expect(approvalComment("resolution_error: boom", tr)).toBe("Onaylayacak kişiler belirlenemedi.");
  expect(approvalComment("Looks good", tr)).toBe("Looks good");
  expect(actorName({ id: "system", name: "Assignment threshold" }, tr)).toBe("Atama eşiği");
  expect(actorName({ id: "u1", name: "Recurring activity" }, tr)).toBe("Yinelenen etkinlik");
});
