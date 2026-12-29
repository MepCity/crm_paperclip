# Mail HTTP write adapter

These authenticated, same-origin routes require `X-CRM-ORG` and use the shared
API error codec (`400` validation/conflict, `401` session, `403` ownership,
`404` missing or foreign-tenant resources). Responses are not cached.

| Method | Path | Request | Response `data` |
| --- | --- | --- | --- |
| GET | `/crm/v2.2/mail/mailboxes` | None (query ignored) | `[{ id, address, name? }]`, with sender policy in the response's `selection` and the name of the present permission to send in `permission` |
| POST | `/crm/v2.2/mail/mailboxes/google/connect` | Optional `{ receive: true }` after showing the notice | `{ url }` |
| DELETE | `/crm/v2.2/mail/mailboxes/{id}` | None, owner only | 204 |
| POST | `/crm/v2.2/mail/messages` | Core `composeMailSchema` fields, including `replyToMessageId` for replies. Plain-text `body` replaces `bodyRef`, and optional `bodyHtml` keeps the design. `permission` as below. | `{ id, status, scheduledAt }` |
| PATCH | `/crm/v2.2/mail/messages` | `{ ids, unread?, starred? }`, at least one mark; all or none | `{ ids, unread?, starred? }` |
| PUT | `/crm/v2.2/mail/messages/{id}/schedule` | `{ scheduledAt }`, in the future | `{ id, scheduledAt }` |
| DELETE | `/crm/v2.2/mail/messages/{id}/schedule` | None; the message becomes a draft again | `{ draftId }` |
| PATCH | `/crm/v2.2/mail/messages/{id}/sharing` | `{ shared: boolean }` | `{ id, shared }` |
| POST | `/crm/v2.2/mail/messages/{id}/links` | `{ module, recordId }` | `{ id, module, recordId, linked: true }` |
| DELETE | `/crm/v2.2/mail/messages/{id}/links` | `{ module, recordId }` | `{ id, module, recordId, linked: false }` |

`id` identifies the message, never the queue job. `module` accepts `leads`,
`contacts`, `accounts`, `deals`, `quotes`, or `invoices`. A message composed with `record` is linked
to it at once if the sender may read the record. Marks and times are the owner's alone, and a
message that is being sent or was sent answers 400 (conflict). Both linking and unlinking require current record
read access and message ownership; sharing also requires message ownership.
There is no admin ownership bypass.

Compose accepts participant arrays from the core contract for `to`, `cc`, and
`bcc`; it also accepts free-text recipient lists in these three fields. All
addresses pass through `parseRecipientList` and the outbox recipient guard.
Whom the organization may write to is a setting of its administrators (see "Permission
to send"). The body cap
is 1,048,576 UTF-8 bytes. Core limits apply to the combined recipient count
and total attachment size/type. The application assigns `bodyRef` and resolves
attachment references from the writer's draft.

Mailboxes, messages and the outbox are in PostgreSQL (`state.ts`, ADR 0009 Addendum B),
so they survive a restart and are the same for every process. Without a usable sender, a compose
request that names no mailbox answers 409 `mail_not_connected`. Tests without a database call
`keepMailInMemory()`; `createMailSeed` builds `mailbox-demo`.

Compose stores the body under a private content reference and calls the core
outbox. Operations with one idempotency key run one after the other, so simultaneous
identical requests return one result. Reusing a key with different content yields
the existing conflict error contract. Responses omit body references, attachment
blob references, tenant/mailbox/provider identifiers, and job/outbox identifiers.
Only the message id and public operation fields are returned.

The application's worker runs `mail_send` at the scheduled time. `provider.ts` opens the mailbox's
grant and sends MIME through Gmail. An attachment `draft:<draft>:<file>` must be a file of the
sender's own draft and is kept when the draft is discarded.

An address that opted out is refused at compose (400) and again before sending
(`lastError` = `opted_out`), see ADR 0051. `template:<template>:<file>` attachments are
accepted from the server only (mass e-mail), never from a request.

## Permission to send

`sending.ts` holds the setting on the Organization Emails tab: closed, one test address, or
everybody. Without a stored choice, or when it cannot be read, nothing is sent. ADR 0009 has the
rule. The guard runs when a message is written and stored, when a planned time is changed, when the
job takes the message and before every request to Gmail. A refusal is a 409 `mail_sending_closed`,
`recipient_not_allowed` or `mail_sending_changed`, or a 403 `mail_not_permitted`, for a person, and the same code is the stored
reason in the outbox and the histories of automatic work. Work that sends later must pass on when it
was asked for or came due (`requestedAt`), by the clock of the database; an unknown moment sends
nothing. Such a moment stays text on its way: a `Date` cuts off the microseconds.

Whoever sends a message (`POST mail/messages`) passes on `permission` from `GET mail/mailboxes`, as
it was when the person clicked. The server cannot know when that was, so a request without it, or
with one that cannot be read, counts as from before every permission: 409 `mail_sending_changed`
while sending is open. A program that calls the API reads `permission` before it sends, too.

A draft in one state leaves once, and the server decides that (`sendDraft` in `write.ts`): a window
names the draft it sends (`draft.id`), and the outbox keeps a hash of the draft and of what its
writer decided (`draft_state`): recipients, subject, text, files, time, one message to each. Whoever
sends that state first sends it; every other window and every repetition gets the same message, also
when the draft could not be stored or an answer got lost. What a window fills in by itself, such as a
font or the record after a merge, is not part of it, and a sender is only when the person chose it
(`draft.senderChosen`). A message that certainly did not leave is sent anew.

What the window shows is what it sends. The draft keeps the sender its writer saw or chose
(`sender`), and a signature that arrives after the click is not put into the text any more.

Nothing old leaves by itself after a change: the writer moves a message to Drafts, or the creator
starts the mass e-mail again. A repeated request that names no draft and finds a failed message
answers 409 `mail_not_sent`, or `mail_delivery_unknown` when it may have left; the draft stays.

`permission.ts` asks the profile's right to send e-mail from the module, on every way in which a
person writes; mail without a record needs that right for any module. The outbox stores the right
with the message (`right`) and its worker asks again.

`MAIL_TEST_RECIPIENT` is an additional brake of the server and never opens anything. When set, only
that address can be written to, whatever the setting says; when empty, the setting decides. Never
commit a real address. Outside production nobody can be written to unless the variable is set or
`GMAIL_TEST_ORIGIN` names a local fake, so that development and tests reach no real mail server.
A value that names no local origin lets nobody be written to.

Password reset, invitations and two-factor sign-in do not use this outbox and do not depend on it.
The invitations and reset links that an administrator sends to portal users have a queue of their
own, but ask the same permission: a refusal is told and the earlier link stays valid.

## Mass e-mail

`../mass-mail/` holds the service and the worker of ADR 0051. A mass e-mail writes ordinary
outbox messages with the key `mass-<id>-<position>`; the worker job is `mass_mail`.

## Conversation reads

`GET /crm/v2.2/mail/conversations` accepts exactly one scope:

- `folder=inbox|sent|drafts|scheduled` (existing folder list).
- `module=Leads|Contacts|Accounts|Deals|Quotes|Invoices&recordId=<id>` (record list), and with
  `folder=scheduled` only what waits there or was not sent.

Incomplete record scope, unsupported module, blank/overlong record id, or another
folder combined with record scope returns the shared 400 validation shape.
Missing folder scope retains the existing `INVALID_FOLDER` response. A missing
or unreadable target record returns 404, including when no mailbox is connected.

Both scopes return `{ connected, data }`, and with more than one page `next` (the
`after` of the following request) and, on the first page, `total`. A page has metadata for
up to 50 conversations. `scheduled` lists what waits, was refused or has an
unknown outcome, soonest first, with `state` = `scheduled|sending|failed|stopped|opted_out|unknown`. Record reads select only messages
linked to that tenant/module/record and readable through the core mail service;
private messages remain owner-only, including for admins. An unlinked message
in a linked thread is excluded. Conversations sort newest first; messages within
each conversation sort oldest first. A conversation spanning folders uses its
newest included message's folder. A record needs no mailbox of
the reader, so its answer is always `connected`. `unread` and `starred` are given for own mail only;
own mail has `shared`, mail of others `owner: { name, former }`. No read state or record links are changed by these GETs.

The browser port exposes `fetchRecordConversations(module, recordId, fetchFn?)`
and the organization-bound factory exposes the same operation. Both use the
same response guards as folder reads. Deal links are supported manually;
automatic participant address matching stays limited to leads, contacts and
accounts under ADR 0009.

## Mailbox selector

`GET /crm/v2.2/mail/mailboxes` returns the authenticated actor's personal and approved
organization senders for compose selection:

- Authentication and same-origin required; `X-CRM-ORG` required; responses are
  not cached (`Cache-Control: no-store`). Query parameters are ignored and not echoed.
- Returns `200 { data: [{ id, address, name? }], selection }`, with personal mailboxes first.
- Personal selection matches the compose ownership rule: `organizationId === ctx.orgId && ownerUserId === ctx.userId && status === "connected"`.
- Disconnected, error, other users' (strictly no admin bypass), and other tenants'
  mailboxes are never listed.
- `address` is the mailbox address, with the member's login email as the fallback for existing
  rows. `name` still comes from the member's profile.
- Exact key set: never returns `ownerUserId`, `organizationId`, `provider`,
  `credentialRef`, `lastSyncAt`, `lastError`, sync settings or any provider identifier.
- The route is read-only. Compose provisions a disconnected mailbox for a writer who uses an organization address and has no mailbox.

## Templates and drafts

Email templates and drafts are stored in PostgreSQL (migration 0025) by
`EmailTemplateStore` and `MailDraftStore` in `@crm/core/mail`. Draft attachments are in the shared blob storage.

- `settings/email_templates` and below: list, content, clone, favorite, sharing,
  folders, merge fields, `preview` (unsaved text) and `render` (a stored template
  with a record's values). Changing anything needs `manageTemplates`; reading and
  rendering is limited to templates the member can see.
- Merge fields are written `${Module.Field}`. Values come from the record as the
  reader may see it, are HTML-escaped in the body, and are empty when the field is
  missing or hidden. Amounts and dates follow the organization's format and time
  zone. A linked record is named only when the reader may open it.
- `isAssociated` marks a template that a cadence email step or a workflow email
  uses. Workflow e-mail renders the template with the sending member’s access.
- The body is HTML rebuilt from an allowlist (`@crm/core/mail/email-html`):
  scripts, event handlers, forms, unsafe links and images from the web are gone.
  A block layout is the same HTML with `data-block` on its parts, starting with
  `<div data-block="page">`; there is no second copy of the layout.
- Images are uploaded files, written `cid:<image id>`. The browser reads them from
  `mail/images/[imageId]`; the message builder adds them as inline parts.
- `settings/email_templates/files` stores an image (`?use=image`) or an attachment
  before its template is saved. A file no template took is dropped after a day.
  Limits: 10 attachments and 3 MB together; 3 MB per image, 10 MB of images.
- `mail/drafts/[draftId]/template_files` copies the files of a template into a
  draft, so a later change of the template does not touch the message.
- `mail/drafts` and below: the author's own drafts only. The client chooses the id,
  so saving again changes the same draft.


## Implementation, stage 1

Configure `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET` and the existing SecretBox keys.
The Google client registers `/api/mail/google/callback` at the origin of `APP_URL`. Optional
`GMAIL_OAUTH_SCOPES` defaults to Gmail send and read-only. Outside production, `GMAIL_TEST_ORIGIN`
can point the Google endpoints at a loopback fake. Connecting an account does not permit sending.

Every member can open the personal Email tab. The remaining settings still require
`emailSettings`. Disconnect retains mail, cancels waiting sends and revokes the grant best effort.
Membership removal deletes credentials through the existing mail cleanup. A user who still owns
a mailbox cannot be permanently deleted, so business mail is never lost with the account.
Organization deletion also cascades to its credentials. Stage 1 registers no receiving job.

## Implementation, stage 2

The personal tab displays the receive window and privacy notice before authorization. The
authorization attempt carries the member's receive choice. For an existing grant, POST
`/crm/v2.2/mail/mailboxes/receiving` enables receiving. PATCH on the same path requests an
earlier run without changing consent or bypassing provider backoff. The Emails page also
requests a run. Those paths only touch the database.

The list route includes the mailbox's last successful sync time and an access-ended indicator
where applicable. Body content is read on demand from GET
`/crm/v2.2/mail/messages/{id}/content`. Files are downloaded from GET
`/crm/v2.2/mail/messages/{id}/attachments/{attachmentId}`. Both routes use the same
owner-or-shared-and-readable-record checks. The attachment response is private and uses
Content-Disposition attachment. Inbound HTML uses a sandboxed frame and remote images are
opened only after consent for that message.

For a large personal folder, PostgreSQL can use the partial folder index to read
organization, mailbox, folder, conversation and timestamp without reading message bodies.
The query groups those index entries, counts groups on the first page and orders by the
latest message. A cursor carries the last group's timestamp and tie-breakers. The metadata
of the selected threads and their attachments is then read in batches, with thread and
record-link indexes for joined results. Grouping still reads the matching folder's index
entries, including beyond 50,000 messages.

### Organization sender settings and replies

The Organization Email Addresses settings require `emailSettings` to verify,
edit, or delete an address. Verification reads the acting administrator's Gmail
send-as list. A primary address or an accepted alias binds the address to that
mailbox and its current Google address. Usability follows the live connection and
membership. Reconnecting the same Google address restores usability for new mail.

The sender selector lists personal mailboxes first, followed by organization
addresses allowed for the member's current profile. Its organization sender ids
identify organization address settings. Delivery mailbox information stays on
the server. The compose endpoint accepts legacy `from` input and uses the approved
server-side sender identity. The writer can read their Sent mail after disconnect.
Deleting an address or disconnecting its delivery mailbox fails waiting mail with
a reason. When policy allows a choice, replies prefer the last available sender
used in the conversation. Reply-To supplies the recipients when present.
The same composer and reply identifier apply when a draft is reopened.

The Organization Email Addresses settings also control the default sender and
whether a member may choose another one. The application resolves the effective
default per profile and rechecks it at submission when choice is disabled.
A configured default cannot be deleted. The settings and their address bindings
stay in the environment where they were configured.
