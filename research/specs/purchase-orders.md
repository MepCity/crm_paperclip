# Purchase Orders — functional spec

Source: read-only look at the reference; it held no purchase orders, so the record page was not seen.

## 1. List (seen)
- Views: All (default), My, Overdue, Shared by me, Shared with me, All Locked. Columns: Subject, Status, Grand Total, Vendor, Contact, Owner. No mass actions.

## 2. Form (seen)
- Left: Owner, Subject (required), Requisition No., Contact, Due Date, Excise Duty, Status (Created). Right: PO Number (typed, not automatic), Vendor (required), Tracking Number, PO Date (today), Carrier (FedEX), Sales Commission.
- No account, deal, quote or sales order. Addresses, terms and description as on a sales order.
- The billing address opens filled; probably with the company address. Not built: the company settings hold none.
- Quick create: Subject, Vendor, Status.

## 3. Line items (seen)
- The same table as on a sales order. The price is the list price of the product; there is no cost price.

## 4. Record page (assumption)
- Notes, attachments, open and closed activities; no conversion. Contacts and vendors list their purchase orders (seen on contacts).

## 5. Stock
- No effect was seen, none is applied.
