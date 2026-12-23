# Trusted domains

Settings > Security Control > Trusted Domain. In the reference this is the list of addresses that client scripts and queries may send requests to; a request to any other address fails. Name and domain are required there, the description is not.

## What it does here

**Nothing asks this list today, so it has no effect yet, and the page says so.**

| Feature | Requests to other addresses |
| --- | --- |
| Functions | None: the code has no network at all ([ADR 0032](../adr/0032-functions-and-schedules.md)) |
| Kiosks | None: their steps read and write records |
| Client scripts | None: the policy around them refuses every address ([ADR 0034](../adr/0034-code-in-the-browser.md)) |
| Widgets | The addresses listed in the widget, or the site it comes from |
| Queries | None: they read the records of this CRM |
| Connections of functions | The hosts the connection names, over `https` only; the server sends the request and refuses private networks ([ADR 0035](../adr/0035-variables-queries-connections.md)) |
| Web tabs, webhooks of workflow rules, e-mail | An administrator writes the address into the setting itself. The reference does not limit them by this list either, so they stay as they are |

Code that gets a way out has to call `isTrustedAddress(ctx, address)` (`packages/core/src/security/trusted-domains.ts`) before every request and for every redirect, and must also check the address behind the name against private networks: a listed name can point anywhere.

## Rules

- Only the Administrator profile sees and changes the list; every change is in the audit log.
- A host name is trusted exactly. Subdomains need entries of their own, because they can belong to somebody else.
- Only `https` on its usual port. IP addresses, names without a dot, wildcards, ports and paths are refused.

Guessed, because the reference does not show it: the format, the limit of 100, that subdomains are not included, the columns of the list, and who may change it.
