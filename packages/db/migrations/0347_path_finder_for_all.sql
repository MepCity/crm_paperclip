-- Organizations made before PathFinder start with the same draft as new ones. A sandbox is made
-- without one. Nothing is added where there already is any, so this can run again.
INSERT INTO path_finders (organization_id, name, stages)
SELECT o.id, 'Sales Journey (Default Path Finder)', '[
    {"id":"stage_1","name":"Lead Created","module":"Leads","touchpoints":["record_create"],"filters":[],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_2","name":"Lead Attempted to Contact","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Attempted to Contact"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_3","name":"Lead Contact in Future","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Contact in Future"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_4","name":"Lead Contacted","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Contacted"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_5","name":"Junk Lead","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Junk Lead"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_6","name":"Lost Lead","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Lost Lead"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_7","name":"Lead Not Contacted","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Not Contacted"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_8","name":"Lead Pre-Qualified","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Pre-Qualified"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_9","name":"Lead Not Qualified","module":"Leads","touchpoints":["record_create","record_edit"],"filters":[{"field":"Lead_Status","value":"Not Qualified"}],"identifiers":["Email","Phone","Mobile","Secondary_Email","id"]},
    {"id":"stage_10","name":"Email Sent","module":"Leads","touchpoints":["email_sent"],"filters":[],"identifiers":["id","Email"]},
    {"id":"stage_11","name":"Contact Created","module":"Contacts","touchpoints":["record_create"],"filters":[],"identifiers":["id","Full_Name","Email","Phone","Account_Name"]},
    {"id":"stage_12","name":"Deal Created - Existing Business","module":"Deals","touchpoints":["record_create"],"filters":[{"field":"Type","value":"Existing Business"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_13","name":"Deal Created - New Business","module":"Deals","touchpoints":["record_create"],"filters":[{"field":"Type","value":"New Business"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_14","name":"Deal Closed Won","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Closed Won"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_15","name":"Deal Closed Lost","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Closed Lost"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_16","name":"Deal Closed Lost to Competition","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Closed Lost to Competition"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_17","name":"Negotiation/Review","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Negotiation/Review"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_18","name":"Proposal/Price Quote","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Proposal/Price Quote"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_19","name":"Identify Decision Makers","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Id. Decision Makers"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_20","name":"Value Proposition","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Value Proposition"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_21","name":"Needs Analysis","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Needs Analysis"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_22","name":"Qualification","module":"Deals","touchpoints":["record_create","record_edit"],"filters":[{"field":"Stage","value":"Qualification"}],"identifiers":["Contact_Name","id","Account_Name"]},
    {"id":"stage_23","name":"Quote Draft","module":"Quotes","touchpoints":["record_create","record_edit"],"filters":[{"field":"Quote_Stage","value":"Draft"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_24","name":"Quote Negotiation","module":"Quotes","touchpoints":["record_create","record_edit"],"filters":[{"field":"Quote_Stage","value":"Negotiation"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_25","name":"Quote Delivered","module":"Quotes","touchpoints":["record_create","record_edit"],"filters":[{"field":"Quote_Stage","value":"Delivered"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_26","name":"Quote On Hold","module":"Quotes","touchpoints":["record_create","record_edit"],"filters":[{"field":"Quote_Stage","value":"On Hold"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_27","name":"Quote Confirmed","module":"Quotes","touchpoints":["record_create","record_edit"],"filters":[{"field":"Quote_Stage","value":"Confirmed"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_28","name":"Quote Closed Won","module":"Quotes","touchpoints":["record_create","record_edit"],"filters":[{"field":"Quote_Stage","value":"Closed Won"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_29","name":"Quote Closed Lost","module":"Quotes","touchpoints":["record_create","record_edit"],"filters":[{"field":"Quote_Stage","value":"Closed Lost"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_30","name":"Sales Order Created","module":"Sales_Orders","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Created"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_31","name":"Sales Order Approved","module":"Sales_Orders","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Approved"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_32","name":"Sales Order Delivered","module":"Sales_Orders","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Delivered"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_33","name":"Sales Order Cancelled","module":"Sales_Orders","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Cancelled"}],"identifiers":["id","Contact_Name","Account_Name","Deal_Name"]},
    {"id":"stage_34","name":"Invoice Created","module":"Invoices","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Created"}],"identifiers":["id","Contact_Name","Account_Name","Sales_Order"]},
    {"id":"stage_35","name":"Invoice Approved","module":"Invoices","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Approved"}],"identifiers":["id","Contact_Name","Account_Name","Sales_Order"]},
    {"id":"stage_36","name":"Invoice Delivered","module":"Invoices","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Delivered"}],"identifiers":["id","Contact_Name","Account_Name","Sales_Order"]},
    {"id":"stage_37","name":"Invoice Cancelled","module":"Invoices","touchpoints":["record_create","record_edit"],"filters":[{"field":"Status","value":"Cancelled"}],"identifiers":["id","Contact_Name","Account_Name","Sales_Order"]}
  ]'::jsonb
FROM organizations o
WHERE o.sandbox_of IS NULL
  AND NOT EXISTS (SELECT 1 FROM path_finders p WHERE p.organization_id = o.id);
