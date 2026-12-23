# ADR 0026 — Price rules, product configurator and guided selling

- Status: Accepted for the experiment
- Depends on: ADR 0016 (product lines), 0017 (access), 0020 (record store), 0022 (price books)
- "Guess" marks what neither the reference application nor its public help pages say.

## Context

Administrators describe how the product lines of quotes, sales orders, purchase orders and invoices
are filled: which price a product gets, which products belong together, and which questions lead to a
product. The rules have to hold for every way a document is written, not only for the form.

## Decision

### 1. Where the rules live

A rule is one entry of kind `cpq_rule` in the record state of its organization (ADR 0020). It is
behind the tenant key and the row-level security of that table, is loaded with the records, and is
read synchronously inside a write. There is no table and no migration of its own.

A rule names its module and its layout. Every module has one layout, so the id is stored and not
compared. Only the built-in product lines are offered; subforms that an organization adds are not.

### 2. One place decides

`lineItemRules` (`records/fixture/line-item-rules.ts`) runs on every write of a document: form,
API, import, mass update, workflow, conversion, clone and merge. The rules run there. The form asks
the service for the same calculation (`POST /crm/v2.2/{module}/actions/preview_lines`), so what it
shows is what will be stored; nothing is calculated a second time in the browser.

Order of the steps: product configurator, price book, price rules, taxes, totals.

### 3. Price rules

- Rules are tried from the top of the list. The **first** rule that fits a line sets it, and only
  its own field: the list price or the discount. The others are not asked.
- A rule fits when its product, the condition of that product and the condition of the document fit.
  A volume price whose ranges do not hold the quantity does not fit (guess), nor does a percentage of
  a product without a unit price (guess).
- Totals and formulas cannot be asked about: a rule would depend on its own result.
- `rate` is a percentage of the product's unit price, or a percentage off the line. `absolute` is the
  price of one unit, or an amount off for one unit, never more than the unit costs.
- `flat`: the range that holds the quantity prices every unit. `slab`: every range prices its own
  units; units outside all ranges cost the unit price (guess). A part of a unit belongs to the range
  of its next whole unit, as in price books.
- A list price from a rule replaces that of a price book, and the book leaves the line. A discount
  is taken off whatever price the line has, a book's too. Taxes come after the discount.

**What a rule may change.** The line remembers the rule that set it (`Price_Rule`).

| Line | Price |
| --- | --- |
| New, or with another product or quantity | The rule decides; what the caller sent is ignored. |
| Stored and otherwise unchanged | Stays, whatever became of the rule since. |
| Stored, and somebody typed another value | The typed value stays and is marked, until the product or the quantity changes. |
| Document changed in something a rule asks about | Priced again, unless the value was typed (guess). |
| No rule fits any more | Back to the unit price, or no discount. |

A changed, switched off or deleted rule therefore never changes a saved document by itself.

**Copies.** A conversion, a clone, and an order or invoice that names its source keep the prices of
the lines they repeat, together with the name of the rule.

### 4. Money

`records/decimal.ts` calculates in whole numbers of any size; every step rounds once, half away from
zero, to the decimals of the home currency, in which documents are kept. A list price keeps nine
decimals where it is an average of slabs or was entered with them, so that the line total is right to
the cent; every other calculated price is rounded to the currency.

### 5. Rights

`features.priceRules` has view, create, edit and delete. Administrators have all of them, every other
profile none until somebody grants it. The service checks each call; pages and buttons follow.
