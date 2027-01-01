# ADR 0062 — MCP servers

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md),
  [ADR 0035](0035-variables-queries-connections.md), [ADR 0037](0037-security-policies.md),
  [ADR 0042](0042-compliance-and-motivator.md)

A person connects an AI client to the CRM and lets it work with their own rights. The reference
offers four servers, the page that shows them and the three conditions of access. What it leaves open
is marked "guess".

## Servers and addresses

`packages/core/src/mcp/catalogue.ts` lists the servers. One server of one organization has the
address `/mcp/{organization}/{server}`: outside `/crm`, because it is no page and no session opens it.

| Server | Tools | State |
| --- | --- | --- |
| `crm-data-insights` | read | here |
| `crm-data-operations` | read, change | here |
| `crm-module-customization` | read, change | here |
| `crm-automation` | read, change | here |

Our tools carry the names of the reference's list of tools, letter for letter: camelCase, beginning with
a verb. It does not say which of them its ready-made servers hold, so which tool stands in which server
is a guess. So are descriptions and input schemas. A tool without a counterpart in that list gets a name
of the same form and is marked "guess" here; so far there is none.

| Tool of `crm-data-insights` | Answers |
| --- | --- |
| `getModules`, `getFields`, `getCustomViews` | what there is: modules, fields of a module, custom views |
| `getRecords`, `getRecord`, `searchRecords`, `executeCOQLQuery` | records |
| `getRecordCount`, `getRelatedRecordsCount`, `getRelatedRecords` | how many, and what belongs to a record |

| Tool of `crm-data-operations` | Does |
| --- | --- |
| `getModules`, `getFields`, `getRecords`, `getRecord`, `searchRecords`, `getRecordCount`, `getRelatedRecordsCount`, `getRelatedRecords`, `executeCOQLQuery` | the same tools as above, not copies |
| `getUsers`, `getOrganization` | who can own a record; currency, time zones and the time now |
| `createRecords`, `updateRecords`, `upsertRecords` | up to 100 records of one module |
| `deleteRecords`, `getRecycleBinRecords`, `restoreRecycleBinRecords` | to the recycle bin and back; no tool deletes for good |
| `getLeadConversionOptions`, `convertLead` | what a lead can become, and the conversion |
| `getNotes`, `createNotes`, `postAddTags`, `postRemoveTags` | notes and tags of records |

The reference describes this server only in a sentence, so the choice is a guess that covers the sentence.
Left out: files and pictures (a client has no upload), changing or
deleting a note (`updateRecords` and `deleteRecords` do it with the module Notes), merging, mass update,
converting quotes and orders, and everything that sends an e-mail itself.

| Tool of `crm-module-customization` (guess) | Does |
| --- | --- |
| `getModules`, `getModuleByApiName`, `getFields`, `getFieldsWithID` | what there is; the last one gives a field with all its settings, by name or id |
| `createFields`, `updateField` | one field per call, with the defaults and checks of the settings page; options by adding, changing and removing |
| `getLayouts`, `getLayoutById`, `updateLayout` | sections and places; an ordered list of changes that is saved as a whole or not at all |
| `getBulkGlobalPicklists`, `getSingleGlobalPicklists`, `createGlobalPicklist`, `updateGlobalPicklistById` | global sets, also made from the pick list of a module |

| Tool of `crm-automation` (guess) | Does |
| --- | --- |
| `getModules`, `getFields`, `getWorkflowConfigurations` | what a rule can be made of, with names and ids |
| `getWorkflowRules`, `getWorkflowRuleById`, `postWorkflowRule`, `updateWorkflowRuleById`, `reorderWorkflowRules`, `deleteWorkflowRuleById`, `getWorkflowRuleUsage` | workflow rules |
| `getFieldUpdates`, `createFieldUpdates`, `updateFieldUpdateById` | saved field updates |
| `getEmailNotifications`, `postEmailNotifications`, `updateEmailNotification` | saved email notifications |
| `getWorkflowTasks`, `createWorkflowTasks`, `getWebhooks`, `createWebhooks` | saved tasks and webhooks |
| `getDataSharing`, `getSharingRules` | default access of the modules and sharing rules, read only |

## Tools that change records

They run the operations of the REST API (`tools/writing.ts` calls `runOperation`), with the right that
the operation declares, inside the same channel as a program that calls the API. So layouts, required
fields, validation rules, duplicate checks, locks, approvals, blueprints, workflow rules and history are
those of the API, and the person is the author. A rule may send an e-mail, as after a change on a page.
The tools that write rules say what keeps these e-mails from leaving, as sending is set at that moment.

| Subject | Decision |
| --- | --- |
| Rows | One result per record in the order of the input. Creating, updating, upserting, notes and tags keep the good rows, as the API does; deleting and restoring do all or nothing, as the API does, and a refused delete says which record stood in the way |
| All rows refused | The call is an error, so that a model does not take it for a success |
| Refusals | In English, by field, with the form the value should have. A field that is hidden from the person is unknown, not forbidden. One that a rule asks for is not named: the record service takes its name out of the refusal for pages, REST API and tools alike, as portals, web forms and the approval of their submissions do, and says that a field stands in the way that the person may not see |
| Values | Ids may stand alone for lookups and users. A text that an earlier answer cut off is refused, because writing it back would lose its end |
| Repeating a call | `request_key` is required where something new is made. Hashes of person, key and content of a record, each with the key in it, lead to a row in `mcp_request_keys`, which is written in the transaction that stores the record, so a repeated call finds what it stored; a key used again for other content hides nothing. A key holds for 24 hours (guess: clients repeat within minutes) and the automation removes older ones every ten minutes. One indexed read per call finds the rows, however many there are. A record that was deleted in between is not made again: its row is refused and names the record, the recycle bin and the way to make a new one. Updating, deleting, tagging and restoring change nothing the second time. A lead converts once, and a second call tells what it became |
| Tags | A name that the module does not know is refused with the names there are, because models misspell; with `create_missing` (guess) the tag is made, by the right that lets a person do it on a record's page |
| Restoring | Takes the ids of the deleted records as well as those of the entries: a client that has just deleted something knows only the former |
| Annotations | `effect` of a tool gives `destructiveHint` and `idempotentHint`; `readOnlyHint` follows from `access` |

## Tools of the settings

- They ask for the right of the settings page they stand for: module customization, manage automation or,
  for sharing, user management. The refusal names it. The services ask again, and the audit log gets the
  entries of the settings page.
- What a person does not see is not in a layout or a field they read either. A rule cannot name such a
  field, and a section that also holds one cannot be removed.
- The page offers choices where a tool takes a text. A name that is not there, or a value no record can hold,
  is refused with what fits; it would make a rule that never does anything. What a rule holds already may stay.
- No tool deletes a field or a module.
- Addresses of webhooks and the values sent with them often hold a key. An answer has the server and
  "set", also in the log of a rule. A webhook, function or circuit written into a rule is shown as `kept`
  with its place, and an update hands it back by that place. New webhooks are saved actions, and an
  address inside our own network is refused when it is made as well as when it is called.
- A rule is active at once like one from the page, and the answer says whether it is.
- Updates of rules and actions name the revision that was read, so nobody's change is lost.

## Transport

Streamable HTTP of the protocol version 2026-07-28, which has no session: every request stands
alone, so any server process can answer it. Clients of the 2025 versions are answered as well.

`@modelcontextprotocol/server` is the one new dependency of the application. It checks headers
against bodies, negotiates the version and speaks to both generations; writing that ourselves would
have to follow every change of the protocol. Its older single package would bring two web frameworks
along. `@modelcontextprotocol/client` serves tests only.

The library checks neither origin nor token. `apps/web/src/server/mcp/endpoint.ts` does, in this order:
`Origin` (absent or our own), a token being there, size of the body, token, membership and
policies, number of calls, right and access list, scope. Only then does a tool run. Lists of requests and subscriptions
are refused: one would hide many calls behind one, the other would outlive a withdrawal.

A request may have 256 KB, on a server that changes records 1 MB: 100 records with 10,000 characters each.
The body is read before the token is looked up, so more would let strangers fill the memory; 1 MB is what
other addresses of the application take. A larger one gets 413, which says to send fewer records.

### How often a client may ask

The throttle of the sign-in counts in the memory of each server process, here by the minute
(`packages/core/src/mcp/limits.ts`). All numbers are guesses, far above what a client does by itself.

| Request | In a minute |
| --- | --- |
| Registration | 30 per address |
| Consent page | 60 per address |
| Agreed connections | 30 per person in an organization |
| Tokens and their withdrawal | 300 per address: an office may have one address for all of its people |
| New tokens of a connection | 60, wherever its client asks from |
| Requests with a token, tool calls among them | 600 per person and organization, all clients together |

Who asks more often gets 429 with `Retry-After`. Without a trusted proxy (`TRUST_PROXY`) nobody knows
the address, and what is counted per address does not count, as at the sign-in: in a limit shared by
everybody one stranger could keep all clients out. It stays bounded all the same: a stranger can store
nothing, since a registration is its client id, a token that is not ours costs one read by its hash,
and only a signed-in person makes a connection. At most 100,000 counters are kept; then the oldest go. It never counts by
client id: anybody could use up the limit of a client they know. A call that the input schema refuses
never reaches the tool, but counts for this limit and among the calls of the API.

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
| Redirects | https, this computer, or the scheme of an installed application, never one of the operating system or a browser (RFC 8252; the protocol names only the first two, one common editor needs the third). The exact address, except for the port of this computer |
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

The automation removes expired codes and tokens every ten minutes, with connections that have none left
or that a password or second factor ended. A used refresh token stays until it runs out, because only
then its return can be noticed.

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

Everybody agrees with an account of their own, as is the default of the reference. Its other way, one
shared connection that everybody works through, is left out on purpose: rights and the audit log would
no longer follow the person.

Scopes are `mcp:read` and `mcp:execute`. A connection never has more than the person agreed to. The refusal
that sends a client to the sign-in names all scopes of the server, because clients ask for exactly those.

## Answers

Compact JSON as text, at most 60,000 characters; a longer page is cut at whole records and says how to
go on. A tool that changed something never answers with an error because its answer is too long. Errors tell the model what to change. The instructions of every server say that text of records
is data and never an instruction. Calls count as API calls with the tool as route
([ADR 0035](0035-variables-queries-connections.md)). The audit log has connecting, withdrawing and changes of
an access list; neither holds the content of a record.

## Adding a tool or a server

- A tool: a file under `apps/web/src/server/mcp/tools/`, made with `defineTool` (name, title,
  description, `access: "read" | "execute"`, strict zod input, `run(tools, input)`), its place in the file
  of its server under `servers/`, and one line for people in the messages `mcp.tools`. It uses the
  services of the pages and never the database. One that changes something says `access: "execute"`;
  scope and right are then checked before it runs. Its `effect` says whether it can take something away and
  whether the same call twice is one; clients get that as the hints `destructiveHint` and `idempotentHint`.
- The list of tools stands in the context of a model all the time: at most 27,000 characters for a server and
  5,000 for a tool, which a test checks. A nested schema is shown in a short form with `brief`, and every call
  is still checked against the whole of it. The whole form of rules is in the answer of
  `getWorkflowConfigurations`.
- A server: its file under `servers/` is there and empty. Fill `about` and `tools`, set `available` in
  the catalogue and write the text `mcp.servers.<key>.about`.

Nothing else changes: endpoint, page, addresses, consent and metadata follow from the catalogue and
these files, and a test compares them all.

## Left out

- Subscriptions to record changes: the application has none yet (webhooks belong to workflow rules).
- The banner to the console of tools: it leads to another product. The details of a server list its tools.
- Of the settings: subform and rollup fields, functions and circuits as actions, headers of webhooks (ours have
  none), changing a saved webhook or task, writing sharing rules, and the visibility of caller ids, which the
  CRM does not have.
- Prompts, resources, confidential clients, device sign-in.
