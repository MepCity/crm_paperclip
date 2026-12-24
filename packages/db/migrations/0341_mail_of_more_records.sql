-- Orders, vendors and cases have an Emails card as well.
ALTER TABLE mail_links DROP CONSTRAINT mail_links_module_check;
ALTER TABLE mail_links ADD CONSTRAINT mail_links_module_check
  CHECK (module IN ('leads', 'contacts', 'accounts', 'deals', 'quotes', 'invoices',
    'sales_orders', 'purchase_orders', 'vendors', 'cases'));
