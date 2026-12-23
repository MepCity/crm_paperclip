# ADR 0037 — Security policies, two-step sign-in, trusted domains and support access

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0009](0009-real-email-and-calendar.md), [ADR 0017](0017-profiles-roles-sharing.md)

## Context

The reference keeps these rules in a separate administration product: policies with four parts, given
to users, roles or groups, in an order. Here an account can belong to several organizations, there
is one database and no central identity service.

## Decisions

1. **The gate is `requireOrgContext`.** Every page, action and API route needs it already. A check
   at sign-in alone would miss open sessions and a second organization.
2. **Password and session rules follow the account, the second step and addresses the organization.**
   There is one password and one session, so the strictest organization decides. An address list
   says where the data of one organization may be opened, and must not shut anybody out elsewhere.
3. **Rules are cached by the access version** of the organization. Every change of people, roles or
   policies raises it, in all server processes. An organization without rules costs one column.
4. **Our own second step instead of the plugin of the auth library.** The plugin can bypass the step
   for "trusted devices", keeps counters per attempt and not per account, and stores its secrets under
   the cookie secret alone. Ours is about 400 lines with the standard library's HMAC, and shares the
   secret box and the audit log.
5. **Our own QR code** (about 220 lines, byte mode, one level of error correction). The alternatives
   were a new dependency in the browser or a picture service that would see the secret.
6. **No administrator approves the first setup.** See "Lost ways in" in
   [security-policies.md](../security/security-policies.md).
7. **Trusted domains** are a list with a check that code has to call (`isTrustedAddress`). Nothing
   calls it yet, and the page says so. Client scripts reach no other address. Widgets do: those a
   widget itself lists, or the site it comes from ([ADR 0034](0034-code-in-the-browser.md)).
8. **Support access stays switched off.** See [support-access.md](../security/support-access.md).

## Rejected

- Signing everybody out when a rule changes: the person who saves it would be the first one out.
- Storing the strength of a password at the moment it is chosen: rules change later.
- A fixed emergency account: a password nobody watches.
