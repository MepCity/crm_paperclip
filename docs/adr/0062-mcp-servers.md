# ADR 0062 — MCP servers

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md),
  [ADR 0035](0035-variables-queries-connections.md), [ADR 0037](0037-security-policies.md),
  [ADR 0042](0042-compliance-and-motivator.md)

A person connects an AI client to the CRM and lets it work with their own rights. The reference
offers four servers, the page that shows them and the three conditions of access. It publishes
neither names nor schemas of its tools: ours are our own. What it leaves open is marked "guess".

## Servers and addresses

`packages/core/src/mcp/catalogue.ts` lists the servers. One server of one organization has the
address `/mcp/{organization}/{server}`: outside `/crm`, because it is no page and no session opens it.

| Server | Tools | State |
| --- | --- | --- |
| `crm-data-insights` | read | here |
| `crm-data-operations` | read, change | later; its card says so and has no button |
| `crm-module-customization` | read, change | later |
| `crm-automation` | read, change | later |

## Transport

Streamable HTTP of the protocol version 2026-07-28, which has no session: every request stands
alone, so any server process can answer it. Clients of the 2025 versions are answered as well.

`@modelcontextprotocol/server` is the one new dependency of the application. It checks headers
against bodies, negotiates the version and speaks to both generations; writing that ourselves would
have to follow every change of the protocol. Its older single package would bring two web frameworks
along. `@modelcontextprotocol/client` serves tests only.

The library checks neither origin nor token. `apps/web/src/server/mcp/endpoint.ts` does, in this order:
`Origin` (absent or our own), a token being there, size of the body (256 KB), token, membership and
policies, right and access list, scope. Only then does a tool run. Lists of requests and subscriptions
are refused: one would hide many calls behind one, the other would outlive a withdrawal.

## Signing in

OAuth 2.1 with PKCE (S256), our application being authorization server and resource server in one.
The auth library's own provider was looked at and not taken: it needs an upgrade of the library, adds
OpenID endpoints nobody asked for and keeps clients, consents and tokens in tables without an
organization, outside of row level security. What we need of it is small.

| Subject | Decision |
| --- | --- |
| Discovery | `/.well-known/oauth-protected-resource/mcp/{organization}/{server}`, `/.well-known/oauth-authorization-server` |
| Clients | Public ones only. Either the address of a client metadata document (read after the person signed in, over the guarded way of [ADR 0035](0035-variables-queries-connections.md)'s connections), or dynamic registration, which the protocol keeps for older clients |
| Registration | Stores nothing: the client id holds name and redirect addresses under a keyed hash. Nobody can fill a table without signing in |
| Redirects | https, this computer, or the scheme of an installed application (RFC 8252; the protocol names only the first two, one common editor needs the third). The exact address, except for the port of this computer |
| Consent | Asked every time. Names client, organization, server, what it may do and where the answer goes; warns when that is this computer or when only the client itself vouches for its name |
| Tokens | Random, stored as SHA-256. Code 1 minute, access 1 hour, refresh 30 days from its last use (guess) |
| Rotation | Every refresh token works once. A code or refresh token that comes back ends the whole connection; a refresh token within ten seconds does not, because clients refresh side by side |
| Binding | A connection belongs to person, organization, server and client. Its token opens nothing else |

`mcp_grants` hangs on the membership with a foreign key: whoever leaves the organization loses the
connections, and an invitation back does not revive them. Every call reads the grant and asks the same
door as the pages (`assertEntry`: address, second factor, age of the password). A connection also ends

- with a change of the password, and when a second factor is set up or taken off by an administrator
  (`users.connections_ended_at`), like sessions;
- after the days and the idle time of the session rules, counted from consent and last use (guess);
- beyond the number of sessions: the newest clients stay (guess).

The page is at `/tab/mcp` and among the settings for developers, for whoever may use or manage the
servers. A person sees and withdraws connections under personal settings, beside the account security.

## Who may

All three are needed, as in the reference:

1. The profile right "API access for MCP": "get data" and "execute actions" apart. Administrators have
   both; every other profile has none until somebody turns it on (guess: a program that reads in bulk
   should be a decision). "Execute actions" shows once a server has such a tool.
2. The access list of the server, kept by whoever manages users. It says "everybody" at first (guess).
3. The ordinary rights. Tools call the record service with the person's context, inside
   `throughChannel("api")` and `throughChannel("external")`: hidden fields, sharing, territories, masks,
   health data and stopped processing hold by themselves.

Scopes are `mcp:read` and `mcp:execute`. A connection never has more than the person agreed to.

## Answers

Compact JSON as text, at most 60,000 characters; a longer page is cut at whole records and says how to
go on. Errors tell the model what to change. The instructions of every server say that text of records
is data and never an instruction. Calls count as API calls with the tool as route
([ADR 0035](0035-variables-queries-connections.md)). The audit log has connecting, withdrawing and changes of
an access list; neither holds the content of a record.

## Adding a tool or a server

- A tool: a file under `apps/web/src/server/mcp/tools/`, made with `defineTool` (name, title,
  description, `access: "read" | "execute"`, strict zod input, `run(tools, input)`), its place in the
  list of the server in `servers.ts` and one line for people in the messages `mcp.tools`. It uses the services of the pages and never the database. A tool that changes
  something says `access: "execute"`; scope and right are then checked before it runs.
- A server: set `available` in the catalogue, add its list and one sentence for models in
  `servers.ts`, and its text `mcp.servers.<key>.about`. The page, the addresses, the
  consent and the metadata follow from both. A test compares them all.

## Left out

- Subscriptions to record changes: the application has none yet (webhooks belong to workflow rules).
- The banner to the console of tools: it leads to another product. The details of a server list its tools.
- Prompts, resources, confidential clients, device sign-in.
