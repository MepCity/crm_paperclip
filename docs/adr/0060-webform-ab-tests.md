# ADR 0060 — A/B tests of web forms

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0019](0019-feature-f-webforms-portals-cadences-journeys-ads.md)

A test shows part of the visitors of an embedded form a variant of it and names the version more
people send. The rules come from the reference's public help pages; what they leave open is marked
"guess".

## Rules

| Subject | Rule |
| --- | --- |
| Versions | The published form (original) and at most 10 variants (guess); one running, paused or planned test per form |
| A variant changes | Fields, their labels, help texts, order and duty; the button; font and colours. Hidden fields, consent boxes that must be ticked (with their wording) and every other setting are those of the form |
| Who | A percentage of all visitors, split by whole shares that add up to 100; only where the form is embedded |
| Start and end | At once or on a day; ends after a time, on a day or with a number of visitors, three months later at most |
| States | Draft, scheduled, running, paused, completed, published. Only a draft can be changed |
| Pause | Everybody sees the original; the end does not move (guess) |
| Stop | A running test can be ended early (guess); deleting asks for that first |
| Winner | Highest conversion (unique submissions of visitors), then fewest given up, then most filled in completely, then the original, then the order of the variants. Nobody when nobody sent the form |
| Publishing | By hand any version; by itself the winner, on request only from a minimum conversion, and never over a form that was published again after the end. Not while another test of the form runs |
| The form meanwhile | Its draft may be edited, publishing it is refused; switched off, it pauses the test and brings it back; deleted, it takes the test along |

## One clock

There are no timers. `settle` in `ab-tests.ts` takes every step whose time has come under the lock of
the form. It runs when a page of the form is asked for, when somebody looks at a test and in the
regular pass of the runtime, so a restart or a second server process changes nothing twice. Everything
that changes a test locks the form first and the test second.

The winner is named ten minutes after the end. Until then forms that were already open still count.

## Visitors

An embedded page without the cookie of the test answers with a redirect that sets one and marks the
address (`_ab=1`). If the cookie does not come back, the browser blocks it: then address, browser and
language tell visitors apart when a trusted proxy names the address, otherwise the visitor sees the
original and is not counted. Sample and variant come from keyed hashes of that identity, so nothing has
to be stored to show the same version again.

The page reports with a signed token that it was seen and begun; programs, prefetching and direct
visits are left out. A row keyed by a hash of the visitor makes each count once. It holds the variant,
three marks and the names of the fields that were filled in, never a value, an address or a browser.
When the numbers are final they are added to the variants and the rows are deleted.

## Data

`webform_ab_tests`, `webform_ab_variants` and `webform_ab_visitors` (0331) with tenant isolation. A
sandbox gets none of them. Erasing a person has nothing to do here: no row names one. What a variant
shows is a row of `webform_versions` in the state `variant`, so submissions go the ordinary way with
the same limits, challenge, allowed locations and approval.

## Left out

An e-mail about the winner: the bell tells the person who started the test.
