# Vendors — functional spec

Source: read-only look at the reference; it held no vendors, so record page and vendor picker were not seen.

## 1. List (seen)
- Views: All (default), My, Unread, Shared by me, Shared with me, All Locked. Columns: Vendor Name, Email, Phone, Website, Owner.
- Actions: mass transfer, mass delete, mass update, manage tags, create purchase orders for products below the reorder level, drafts, mass email, approve, find duplicates, export, print.
- Related-module filters: activities, e-mails, contacts, notes, purchase orders, products.

## 2. Form (seen)
- Image; Vendor Information: Owner, Phone, Website, Category (free text) | Vendor Name (required, 120), Email, GL Account, Email Opt Out.
- GL Account has no empty choice; Sales-Software is the default. Eight values.
- One address block without a copy button; Description.
- Quick create: name, phone, email.

## 3. Links
- `Products.Vendor_Name` and `Purchase_Orders.Vendor_Name` point here (seen).
- Assumption for the record page: notes, attachments, products, purchase orders, contacts, activities.

## 4. Not built
- Purchase orders for products below the reorder level (never opened), mass email.
