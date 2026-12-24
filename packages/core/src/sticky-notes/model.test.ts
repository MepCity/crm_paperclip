import { describe, expect, it } from "vitest";
import { sanitizeStickyNote, stickyNoteChangeSchema, stickyNoteText } from "./model";

describe("the text of a sticky note", () => {
  it("keeps the formatting a note offers", () => {
    const html =
      '<div><b>Ara</b> <i>i</i><u>u</u><s>s</s></div><ul><li>bir</li></ul><font size="5" color="#e53935">büyük</font><span style="background-color: rgb(253, 216, 53)">sarı</span>';
    expect(sanitizeStickyNote(html)).toBe(html);
    expect(stickyNoteText(html)).toContain("Ara");
  });

  it("drops scripts, links, images, handlers and foreign styles", () => {
    expect(
      sanitizeStickyNote(
        '<script>x()</script><img src=x onerror=y()><a href="javascript:z()">l</a><b onclick="q()" style="position:fixed;color:red;background-color:#fff">k</b><font size="9" color="url(x)">f</font>',
      ),
    ).toBe('l<b style="background-color: #fff">k</b><font>f</font>');
  });

  it("asks for the revision a text was written on", () => {
    expect(stickyNoteChangeSchema.safeParse({ body: "x" }).success).toBe(false);
    expect(stickyNoteChangeSchema.safeParse({ body: "x", revision: 1 }).success).toBe(true);
    expect(stickyNoteChangeSchema.safeParse({ userId: "x" }).success).toBe(false);
  });
});
