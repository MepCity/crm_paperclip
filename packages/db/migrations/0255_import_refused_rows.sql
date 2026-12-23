-- The rows an import did not take, with their values, so that they can be corrected and imported
-- again: {"headers": [...], "rows": [{"row": 7, "cells": [...]}]} as text, because a cell may hold
-- characters that jsonb refuses. They go with the import after seven days, and earlier when a
-- person is erased or records of the module are deleted for good (ADR 0005 §3, ADR 0042).
ALTER TABLE transfer_imports ADD COLUMN refused text;
