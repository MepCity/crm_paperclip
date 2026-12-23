import { describe, expect, it } from "vitest";
import { readVcf } from "./vcf-read";

const LEAD = [
  "First_Name",
  "Last_Name",
  "Company",
  "Designation",
  "Email",
  "Secondary_Email",
  "Phone",
  "Mobile",
  "Fax",
  "Website",
  "Street",
  "City",
  "State",
  "Zip_Code",
  "Country",
  "Description",
].map((apiName) => ({ apiName, label: apiName.replaceAll("_", " ") }));
const read = async (lines: string[], fields = LEAD, maxRows = 10) => {
  const {
    headers,
    rows,
    mapping,
    lines: numbers,
  } = await readVcf(lines.join("\r\n"), { maxRows }, fields);
  const of = (row: number) =>
    Object.fromEntries(headers.map((header, column) => [header, rows[row]?.[column]]));
  return { headers, rows, mapping, numbers, of };
};
const card = (...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD"];

describe("reading contact cards", () => {
  it("fills the fields of a person", async () => {
    const { of, mapping, headers } = await read(
      card(
        "N:Yılmaz;Ayşe;Nur;Dr.;",
        "FN:Dr. Ayşe Nur Yılmaz",
        "ORG:Örnek A.Ş.;Satış",
        "TITLE:Müdür",
        "EMAIL;TYPE=INTERNET:ikinci@example.test",
        "EMAIL;TYPE=INTERNET,PREF:ayse@example.test",
        "TEL;TYPE=WORK,VOICE:+90 212 000 00 01",
        "item1.TEL;TYPE=CELL:+90 532 000 00 02",
        "TEL;TYPE=WORK,FAX:+90 212 000 00 03",
        "ADR;TYPE=HOME:;;Ev Sok. 1;Ankara;;06000;Türkiye",
        "ADR;TYPE=WORK:;Kat 2;Bağdat Cad. 5\\, B Blok;Kadıköy;İstanbul;34000;Türkiye",
        "NOTE:İlk satır\\nikinci\\; satır",
        "BDAY:1985-04-23",
      ),
    );
    expect(of(0)).toMatchObject({
      "First Name": "Ayşe Nur",
      "Last Name": "Yılmaz",
      Company: "Örnek A.Ş.",
      Designation: "Müdür",
      Email: "ayse@example.test",
      "Secondary Email": "ikinci@example.test",
      Phone: "+90 212 000 00 01",
      Mobile: "+90 532 000 00 02",
      Fax: "+90 212 000 00 03",
      Street: "Bağdat Cad. 5, B Blok, Kat 2",
      City: "Kadıköy",
      State: "İstanbul",
      "Zip Code": "34000",
      Country: "Türkiye",
      Description: "İlk satır\nikinci; satır",
      BDAY: "1985-04-23",
    });
    // What the module has no field for is shown, but goes nowhere by itself.
    expect(mapping[headers.indexOf("BDAY")]).toBeNull();
    expect(mapping[headers.indexOf("Email")]).toBe("Email");
  });

  it("reads folded, quoted-printable and grouped lines of old cards and skips pictures", async () => {
    const { of, rows } = await read([
      "BEGIN:VCARD",
      "VERSION:2.1",
      "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=C3=87elik;=C5=9Eule;;;",
      "NOTE;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:uzun=",
      " not",
      "PHOTO;ENCODING=BASE64;JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD",
      " AAAA:BBBB",
      "",
      "TEL;HOME:0312 000 00 00",
      "EMAIL:sule@exam",
      " ple.test",
      "END:VCARD",
    ]);
    expect(rows).toHaveLength(1);
    expect(of(0)).toEqual({
      "First Name": "Şule",
      "Last Name": "Çelik",
      Email: "sule@example.test",
      Phone: "0312 000 00 00",
      Description: "uzun not",
    });
  });

  it("finds a last name where the card has only a shown name or a company", async () => {
    const { of, numbers } = await read([
      ...card("FN:Mehmet Ali Kaya"),
      ...card("N:;;;;", "ORG:Tek Şirket"),
    ]);
    expect(of(0)).toMatchObject({ "First Name": "Mehmet Ali", "Last Name": "Kaya" });
    expect(of(1)).toMatchObject({ "Last Name": "Şirket", Company: "Tek Şirket" });
    expect(numbers).toEqual([1, 2]);
  });

  it("reads one line of very many pieces in good time", async () => {
    const pieces = Array.from({ length: 100_000 }, () => "=C3=A7ok uzun bir not=");
    const { rows } = await read([
      "BEGIN:VCARD",
      "N:Not;Uzun",
      "NOTE;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:=",
      ...pieces,
      "",
      "END:VCARD",
    ]);
    expect(rows[0]?.at(-1)?.startsWith("çok uzun bir notçok")).toBe(true);
  });

  it("refuses a file without a card, a cut one and too many", async () => {
    await expect(read(["Ad;Soyad"])).rejects.toMatchObject({ code: "empty_file" });
    await expect(read(["BEGIN:VCARD", "FN:A"])).rejects.toMatchObject({ code: "malformed_vcf" });
    await expect(read([...card("FN:A"), ...card("FN:B")], LEAD, 1)).rejects.toMatchObject({
      code: "too_many_rows",
    });
  });
});
