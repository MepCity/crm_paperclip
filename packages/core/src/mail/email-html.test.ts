import { describe, expect, it } from "vitest";
import { sanitizeNoteHtml } from "../records/note-html";
import { emailImageIds, hasEmailContent, keepEmailImages, sanitizeEmailHtml } from "./email-html";

const image = "0b8f4c1e-5a5e-4d0a-9d5b-0c6f1f7f2a10";
const clean = sanitizeEmailHtml;

describe("sanitizeEmailHtml", () => {
  it("returns every body stored before it existed unchanged", () => {
    for (const written of [
      "<p>Merhaba ${Leads.Last_Name},</p><div><br></div><div>A &amp; B &lt;c&gt;</div>",
      '<ul style="list-style-type: square; margin-left: 12px"><li>Bir</li></ul>',
      '<span style="color: #ff0000; background-color: rgb(1, 2, 3)">x</span>',
      '<font color="#00f">mavi</font><blockquote>söz</blockquote>',
      '<a href="https://example.com/?a=1&amp;b=%C3%A7">bağ</a><a>boş</a>',
      '<div style="padding-left: 20px"><b>k</b><sub>1</sub></div>',
    ]) {
      const stored = sanitizeNoteHtml(written);
      expect(clean(stored)).toBe(stored);
    }
  });

  it("removes scripts, event handlers, forms and frames", () => {
    expect(clean('<p onclick="x()">a</p><script>x()</script><style>p{}</style>')).toBe("<p>a</p>");
    expect(
      clean(
        '<form action="https://evil.test" method="post"><input name="q">ad<button>Go</button></form>',
      ),
    ).toBe("adGo");
    expect(clean('<iframe src="https://evil.test"></iframe><svg><a href="x"/></svg>b')).toBe("b");
    expect(clean('<meta http-equiv="refresh" content="0"><base href="https://evil.test">c')).toBe(
      "c",
    );
    expect(
      clean('<table onmouseover="x()"><tr><td background="https://evil.test/a">1</td></tr>'),
    ).toBe("<table><tr><td>1</td></tr>");
  });

  it("keeps only web and mail links, also when the scheme is disguised", () => {
    for (const href of [
      "javascript:x()",
      "java\nscript:x()",
      "&#106;avascript:x()",
      " JaVaScRiPt:x()",
      "data:text/html,x",
      "vbscript:x",
      "/relative",
    ])
      expect(clean(`<a href="${href}">k</a>`), href).toBe("<a>k</a>");
    expect(clean('<a href="${Leads.Website}">k</a>')).toBe(
      '<a href="${Leads.Website}" target="_blank" rel="noopener noreferrer">k</a>',
    );
    expect(clean('<a href="${Leads.Website}javascript:">k</a>')).toBe("<a>k</a>");
  });

  it("shows uploaded images only", () => {
    expect(clean(`<img src="cid:${image}" alt="A &quot;b&quot;" width="200" onerror="x()">`)).toBe(
      `<img src="cid:${image}" alt="A &quot;b&quot;" width="200">`,
    );
    expect(clean(`<img src="blob:http://x/1" data-image="${image}">`)).toBe(
      `<img src="cid:${image}" alt="">`,
    );
    for (const src of ["https://evil.test/?m=${Leads.Email}", "data:image/png;base64,AA", "cid:x"])
      expect(clean(`a<img src="${src}">b`), src).toBe("ab");
  });

  it("keeps the styles of a designed message and refuses the rest", () => {
    const kept =
      '<td align="center" width="50%" style="padding: 12px 24px; border-top: 1px solid rgb(204, 204, 204); font-family: Arial, \'Times New Roman\'; font-size: 14px">x</td>';
    expect(clean(kept)).toBe(kept);
    expect(
      clean(
        '<div style="position: fixed; top: 0; background: url(https://evil.test/a); width: expression(x()); color: red; margin: -20px; display: none; font-family: a\\;b">x</div>',
      ),
    ).toBe('<div style="color: red">x</div>');
    expect(clean('<div data-block="columns">a</div><div data-block="evil">b</div>')).toBe(
      '<div data-block="columns">a</div><div>b</div>',
    );
  });

  it("gives the same result when it runs again", () => {
    const once = clean(
      `<table border=1 cellpadding='4'><tr><td colspan=2 style='text-align:RIGHT'>1<td>2</table><font color=red face="Arial">x</font><img src=cid:${image.toUpperCase()}>`,
    );
    expect(clean(once)).toBe(once);
    expect(once).toContain(`cid:${image}`);
  });

  it("reads a long text of open brackets in no time", () => {
    const start = Date.now();
    expect(clean("<a".repeat(200_000))).toHaveLength(200_000 * 5);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

it("names the images of a message and can leave one out", () => {
  const other = image.replace("0b", "0c");
  const html = `<p><img src="cid:${image}" alt="a>b"><img src="cid:${other}" alt=""></p>`;
  expect(emailImageIds(html)).toEqual([image, other]);
  expect(keepEmailImages(clean(html), (id) => id === other)).toBe(
    `<p><img src="cid:${other}" alt=""></p>`,
  );
});

it("counts an image as content", () => {
  expect(hasEmailContent("<p>&nbsp;<br></p>")).toBe(false);
  expect(hasEmailContent(`<p><img src="cid:${image}" alt=""></p>`)).toBe(true);
});
