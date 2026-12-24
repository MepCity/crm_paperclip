# ADR 0048 — Templates of printed documents

- Status: accepted
- Date: 2026-12-24
- Scope: Settings › Templates › Inventory; print preview, PDF and e-mail attachment of quotes, sales orders, purchase orders and invoices. Mail merge uses the same templates (ADR 0052).

## Context

Until now each of the four documents had one fixed print page, and "Export to PDF" opened the print window of the browser. The reference CRM lets an organization design these documents. Its list of templates was observed; the inside of its editor was not, so blocks, settings and gallery designs are ours.

## Decision

1. **One filled document, two writers.** `fillTemplate` (`apps/web/src/server/inventory-templates/fill.ts`) fills a template on the server and returns a `PrintDocument`: texts only, in the reader's language and formats. The browser draws it as HTML (`print-sheet.tsx`); `packages/core/src/inventory-templates/pdf.ts` writes it as a PDF. Neither reads the record, so they cannot show different values.
2. **The PDF is written on the server with pdfmake** (MIT). It needs no browser process, repeats the head of a table over the pages, knows page numbers, and carries Roboto with the Turkish letters. A headless browser would have drawn any CSS, but is a second service to run and a program that can load addresses. The library's access to addresses and to local files is refused by policy; images are handed over as bytes. This replaces "No server-side PDF" of ADR 0016 §9. Other modules still print through the browser.
3. **A template is data, not HTML.** `model.ts` holds the schema: page setup, header, body and footer made of blocks. "Add HTML" and "Add plain text" are two further kinds with one text each. Every HTML text is rebuilt from a list of allowed tags and styles on each write and again after it was filled; scripts, forms, images by address and fonts are not on the list. Images are uploaded PNG or JPG files of the organization.
4. **Merge fields** are the tokens of e-mail templates (`${Module.Field}`), with the sources Organization, Document, Users, Variables and Products, and Page in the header and footer. A row that names `Products` repeats for every line. The product name must be in the product table and in such a row. Unknown fields are marked in the editor, may be saved after a question, and print as nothing.
5. **Rights.** A value comes from the record service with the reader's rights: a hidden field, its label and its total row are left out. Printing needs the profile's "Print View" of the module, changing a template needs `manageTemplates`. Templates are private, shared with people, roles or groups (to use or to edit), or public. A template that cannot be seen answers like a missing one.
6. **Defaults** belong to a module and a layout. Only a public template can be a default, because everybody prints with it. Without one, the ready template is used; if that was deleted, its definition in the code.
7. **Ready templates** are added once per organization. They equal the print page that was there before, and may be changed or deleted.
8. **Saving names the revision** it was made from; a template that somebody else changed meanwhile is not overwritten.

## Consequences

- The editor shares its list of blocks, dragging and keyboard control with the e-mail template editor (`block-list.ts`, `block-stage.tsx`), and both kinds share one list screen.
- The screen shows one long page. Only the PDF has pages, repeated heads and page numbers, so Print prints the PDF where the browser can show one.
- Fonts other than Roboto, right-to-left text and scripts such as Arabic or Chinese are not covered.
- A document of many products is held in memory while it is written; a filled HTML text has an upper size.
