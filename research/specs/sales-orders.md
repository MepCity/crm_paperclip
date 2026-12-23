# Sales Orders — functional spec

Source: read-only look at the reference with one order; nothing was saved.

## 1. List (seen)
- Views: All (default), My, Shared by me, Shared with me, All Locked. Columns: Subject, Status, Grand Total, Deal, Contact, Account, Owner.
- No mass transfer, delete or update, like Quotes.

## 2. Form (seen)
- Left: Owner, Subject (required), Customer No., Quote, Pending, Carrier (FedEX), Sales Commission, Account (required on the form). Right: Deal, Purchase Order (plain text), Due Date, Contact, Excise Duty, Status (Created).
- Status: Created, Approved, Delivered, Cancelled; a plain choice without a stage bar.
- Billing and shipping address, line items with totals, terms, description. The order number is automatic and not on the form.
- Quick create: Subject, Status, Account.

## 3. What a choice fills in (seen)
- Account: its billing address. Deal: nothing. Contact: its address as billing address, empty parts included. Quote: subject, account, address, lines, totals and adjustment; the deal chosen before was cleared.
- We fill the same. A quote and a contact replace, blanks included; an account fills empty fields only (ADR 0022).

## 4. Totals (seen)
- Subtotal is the sum of the rows after line discount. Then document discount, tax, adjustment, grand total. The tax rate cannot be typed on a document.

## 5. Record page (seen)
- Convert offers only Invoice. Business card: order number, status, due date, owner, pending.
- Lists: notes, connected records, attachments, invoices, open and closed activities, e-mails.
- Account, contact, deal and quote list their sales orders. The reference shows none on a product; ours do, as with quotes and invoices.

## 6. Stock (seen once)
- Both products of the only order (status Created) had 1 in demand and unchanged stock, and were modified in the minute the order was made.
