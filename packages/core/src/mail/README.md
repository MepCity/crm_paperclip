# Mail core boundary

ADR 0009 Q1/Q4/Q5/Q8 uses the mail repository, job handlers and provider ports. The application
wires Google for personal mailbox authorization, outbound delivery and receiving.

`MailRepository` is a trusted connector/storage port, not a user API. The application
keeps mailboxes in PostgreSQL (`createPostgresMailRepository` and
`createPostgresCredentialStore` from `@crm/core/mail/storage`, migration 0250); tests
and the worker's fake mode use the in-memory adapter. Both pass
`repository-contract-suite.ts`. An adapter validates strict row schemas, tenant-local foreign keys,
unique personal mailboxes and insert-only provider message identities. Returned
rows are detached copies. Only the owner service action sets sharing; an inbound
insert is always private, even if its caller supplies `sharedByOwner: true`.
Schema inputs and public errors must never contain raw provider errors, tokens
or passwords. Safe public `lastError` text is the connector's responsibility;
`credentialRef` is an opaque locator for a separate SecretBox, never a secret.

`createMailService` rechecks ownership, tenant and record visibility on each
operation. A shared message requires at least one currently readable linked
record; role/admin status grants no exception. Nonowners cannot mutate sharing
or links. Attachment metadata uses the same message read boundary; bytes remain
private and are not fetched here. Nonowners see only links to readable records.
The record address lookup is trusted server code; exact normalized address and
tenant checks are repeated here, with no domain fallback and no BCC matching.

`assertRecipientAllowed` is a fail-closed development guard, not a sender. The
sender calls it with all envelope recipients, including CC/BCC, and
an environment-configured allow-list of exactly one address before real sending.
The configured address is not stored by this module.

## Decisions and open follow-ups

- No deviation from the approved board decisions.
- Automatic linking marks an association ambiguous only when at least one
  normalized participant address that found it matches multiple distinct records.
  Different addresses with unique matches remain unambiguous. Manual associations
  are preserved when auto-linking repeats. Unlink removes the current association;
  an explicit later `linkParticipants` call may rediscover it. Persistent manual
  exclusions across future sync runs need a connector policy decision.

## Gmail connector (`connectors/gmail/`)

`MailConnector` (list changes by history-id cursor, fetch, send raw MIME,
revoke, disconnect) is implemented for Gmail over an injected `HttpTransport`;
the connector uses the transport for each HTTP call. Config comes from env names `GMAIL_OAUTH_CLIENT_ID`,
`GMAIL_OAUTH_CLIENT_SECRET` and optional `GMAIL_OAUTH_SCOPES` (space separated), read with
`readGmailConfig`; no values are committed. The refresh token is stored only as
SecretBox ciphertext in a `CredentialStore` under the mailbox's `credentialRef`;
access tokens stay in memory. A 401 triggers one refresh, then `auth_revoked`;
429, rate-limit 403s and 5xx are `retryable` with `retryAfterSeconds`. Errors carry no provider
body. Production uses the bounded receive methods. The older connector port remains available
for the ephemeral worker and its contract tests.

## MIME (`mime.ts`)

`composeMime` is a pure function that builds the raw RFC 5322 message the
Gmail connector sends. Lines are CRLF, headers fold at 76 characters (hard cut
at 998). Non-ASCII subjects and display names use RFC 2047 UTF-8 B encoded-words
(max 45 bytes each, code points never split); non-ASCII attachment names add an
RFC 2231 `filename*`. Rule: every body part and attachment is base64 with
76-character lines. Layout: text only → `text/plain`; text+html →
`multipart/alternative`; attachments wrap that in `multipart/mixed`. BCC is never
written to headers; `envelopeRecipients` returns to+cc+bcc for the sender. CR/LF
in names, subject, addresses or ids throws. Boundary and Message-ID are
injectable. Recipient policy checks belong to the sender, not here.

## Outbox (`outbox.ts`)

`compose` stores the message, its text, the outbox item and the `mail_send` job in one
repository transaction. The handler takes an item with `moveOutboxItem` from `queued` to
`sending` before it calls the `MailSender`; of several workers one gets it. An outcome
nobody can prove ends as `failed` with `delivery_unknown` and is never sent again by
itself. `onFailed` settles jobs whose process died: `sending` is held, `queued` gets a
new job. `recipientGuard` refuses recipients the organization may not write to, and mail that was
asked for (`requestedAt`) before the present permission began (`recipient-policy.ts`, `sending.ts`,
ADR 0009); a repository that knows no setting means closed. Automatic work passes the time its step
came due. A sender finds
the bytes of an attachment through `mail_attachments.blob_id`.

## Unsubscribing (`unsubscribe.ts`, `unsubscribe-links.ts`, `opt-out.ts`)

ADR 0051. A body names a link as `${Unsubscribe.Default}` or `${Unsubscribe.L<id>}`; the sender
replaces it by the sealed address of the recipient and adds the `List-Unsubscribe` headers. The
outbox refuses an address that opted out, at compose and before sending.

## Ephemeral receiver (`sync.ts`)

`createMailSyncHandler` runs one batch for each configured Inbox/Sent folder.
`MailRepository.getSyncState` / `putSyncState` store a detached tenant/mailbox/folder
cursor, `lastSyncedAt`, and a safe classified `lastError`. The cursor advances
only after all messages, attachment metadata and automatic record links have
been written. A failed batch retains its previous cursor and success time;
insert-only provider identities and idempotent metadata/link writes allow replay.
Drafts remain local compose state and are skipped by inbound sync.

Inbound linking uses `matchRecordLinks` with the exact tenant/address-checked
lookup results. It links every match and applies the matcher’s message-wide
ambiguity flag. BCC and domain matches are excluded. Manual associations survive
replay, including manual-only targets. Message sharing remains private by default.

Connector `retryable` failures and storage failures use bounded queue retries;
Retry-After is respected. `auth_revoked` sets mailbox status to `error`, records
the safe folder error and fails permanently. Disconnects also stop synchronization.
Worker checkpoints guard provider calls and writes against cancellation/lease loss;
this is process-local fencing, not a transactional or distributed guarantee.

`createMailboxSyncScheduler(context, queue).enqueueMailboxSync(mailboxId)` shares
pending exclusion across scheduler instances using the same queue. It returns the
existing queued/running job and assigns a fresh generation key after a terminal
job, because the queue retains old idempotency keys. This staging helper is
process-local: durable atomic enqueue/exclusion belongs to the later approved
persistence adapter. It creates no polling timer.

`apps/worker` registers both `mail_send` and `mail_sync` in explicit `--ephemeral`
mode. Its fake connector returns empty batches and its fake sender rejects all
sends. Neither uses real credentials, provider HTTP or a real mailbox.


## Implementation, stage 1

Google grants use PKCE and require Gmail send and read-only access. Migration 0376 adds mailbox
addresses and encrypted, ten-minute authorization attempts consumed in PostgreSQL. The application
resolves private message bodies and retained blobs before sending through the existing outbox.
Revoked access marks the current grant as expired. Disconnect deletes credentials and cancels queued
messages. A lost submission response stays delivery unknown. No receiving job is registered.

## Implementation, stage 2

The PostgreSQL receiver uses a separate queue lane and one active job per mailbox. It records a
pre-window history cursor, Gmail page token, pending message ids and skip count. Each message
and its progress commit under the current grant and job lease. A successful job releases its
lease and either continues the window or waits two minutes. Recovery can recreate a missing job.
The read budget allows a burst of 900 units and replenishes 1,800 units a minute per Google login.
Provider Retry-After waits survive restarts and a manual refresh.

The newest 30 days of Inbox and Sent are imported. History applies changes to labels and mailbox
membership. Recovery from a stale history cursor also checks stored label state. Provider ids are
scoped to the mailbox and Google address. The receiver uses provider id or Message-ID to recognize
CRM Sent copies, including those appearing in an organization sender's delivery mailbox. It
defers reconciliation while their outbox intents are sending. Erasure records a mailbox-local
skip so history replay cannot restore a removed message.

An organization sender is a verified address backed by one connected Google mailbox.
The outbox keeps the writer's private copy and records the delivery mailbox and its Google
address at submission. Customer mail applies the current sender policy. A reply prefers the
conversation's last sender when choice and profile access allow it. Scheduled mail keeps its
selected sender and rechecks policy at delivery. Trusted staff notices use personal mailboxes.
Both routes share the recipient guard.

A reply uses the parent message in the writer's mailbox and keeps In-Reply-To and References.
Gmail thread ids are used for delivery within that mailbox. Cross-mailbox replies keep the
writer's CRM conversation without carrying the delivery mailbox's provider thread. Outbound
Message-IDs are stable per outbox intent and use the chosen sender's domain when valid.

The receiver stores sanitized HTML and text separately from message metadata. Files over 20 MiB,
unsupported file types, and content beyond the 25 MiB message budget are listed as unavailable.
Other files are fetched at first use and run through the existing private blob file policy.
A retained file remains available after disconnect. A file still at the provider needs the
original connected grant. Archive and trash hide the message from the personal folders, while
record links and sharing remain. The receiver keeps hidden metadata so a later restore can use it.
