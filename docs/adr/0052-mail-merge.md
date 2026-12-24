# ADR 0052 — Mail merge

- Status: accepted
- Date: 2026-12-24
- Scope: Settings › Templates › Mail Merge; "Mail Merge" in the record menu and among the actions for selected records.

## Context

The reference CRM writes letters from records. Its list of templates and its menu entries were observed; its document editor belongs to another product and was not. ADR 0048 already gave us an editor for pages, one filled document for screen and file, and a PDF writer.

## Decision

1. **A letter is an inventory template with another use.** The column `use` (`document` or `merge`) keeps the two lists and their folders apart. Editor, sharing, preview and PDF are the same code. A merge template belongs to any module with mail merge, has a list of products only for the four documents, and is never the default of a print page.
2. **Linked records.** Besides the fields of the module, a letter can name fields of the record behind each lookup and of the owner: `${Contacts__Account_Name.Phone}`. A linked record is read with the reader's rights; one that cannot be opened prints as nothing. Links go one step.
3. **A merge is a row in `document_merges`.** Up to 10 records are written while the person waits; more go to the job queue, and the bell tells when the file is there. The worker gives other work its turn between two records. A run that was cut off starts a new file, but attaches nothing twice.
4. **One file or an archive.** `PdfJoiner` joins finished PDF files of our own writer as a stream and stores equal parts, such as fonts and logos, once. It is no general PDF tool. Every letter keeps its own page numbers. The archive has one PDF for each record.
5. **Rights.** "Print View" of the module is needed. Several records leave the application as an export does, so they need the export permission as well. The channel of an export applies (ADR 0042): fields that may not be exported stay empty; records that are locked, deleted or out of reach are left out and counted. Rights are checked again when a waiting merge begins.
6. **Limits.** 500 records and 100 MB for one merge, three merges under way for one person, 24 hours until the file is removed.
7. **Files** lie beside the exports, are found only through the row, and only by the person who started the merge. Erasing a person's data removes all merges of the organization, because a file can name anybody.

## Consequences

- Word files are not read or written. A `.docx` would need a second renderer, or a conversion that loses what our editor cannot show.
- The selection is that of the list page, not of a whole view.
- Lists of related records and subforms cannot be repeated in a letter.
- Sending a letter by e-mail is offered for one record. A message to many people is a mass e-mail.
