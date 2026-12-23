import { describe, expect, it } from "vitest";
// @ts-expect-error The CLI is a JavaScript module used directly by CI.
import { compareBaseline, filterUnauthorizedExemptions, scanSource } from "./check-ui-messages.mjs";

describe("UI message AST guard", () => {
  it("catches JSX, accessible names, label arrays and feedback strings", () => {
    const hits = scanSource(
      `const rows = [{label: 'Owner'}]; const x = <><p>Hello</p><input aria-label="Email" placeholder={'Search'} /></>; toast('Saved'); setError('Failed');`,
    );
    expect(hits).toHaveLength(6);
  });
  it("ignores identifiers, API values and translated expressions", () => {
    expect(
      scanSource(
        `const wire = {apiName: 'Leads', status: 'Open'}; const x = <input aria-label={t('email')} data-module="Leads" />;`,
      ),
    ).toEqual([]);
  });
  it("catches texts cut into literal pieces and glued back", () => {
    for (const source of [
      `export const FEEDS_LABEL = ["Feed", "s"].join("");`,
      `const title = "Fee" + "ds";`,
      ["const title = `$", "{'Feed'}s`;"].join(""),
      `const label = ["Record", "Name"].join(" ");`,
    ])
      expect(scanSource(source), source).toHaveLength(1);
  });
  it("ignores glued class lists, paths and pieces with values", () => {
    expect(
      scanSource(
        `const a = ["box-border w-[calc(var(--x)/2)]", "px-3"].join(" "); const b = "/crm/" + "x"; const c = ["Hello", name].join(" "); const d = \`\${count} items\`;`,
      ),
    ).toEqual([]);
  });
  it("catches the fallback texts of errors", () => {
    for (const code of [
      'setError(e instanceof Error ? e.message : "Failed to load data.")',
      'setFormError(messageOf(e) ?? "Error saving campaign.")',
      "setLocationError(e.message || `Failed to add location.`)",
      'setRulesError("Failed to save rule.")',
      'setError(messageOr(e, "Failed to load journey"))',
    ])
      expect(scanSource(code), code).toHaveLength(1);
  });

  it("ignores codes, states and translated fallbacks", () => {
    for (const code of [
      'setProblem(kind === "load" ? "load" : "save")',
      'setMessageKind(ok ? "success" : "error")',
      'setError(e instanceof Error ? e.message : t("loadErrors.ads.load"))',
      'setError(e.code === "not found" ? null : e.message)',
      'setErrorCode("not known here")',
    ])
      expect(scanSource(code), code).toEqual([]);
  });

  it("rejects new and stale exemptions including moving a literal", () => {
    const before = scanSource(`const x = <p>Hello</p>`);
    const after = scanSource(`\nconst x = <p>Hello</p>`);
    expect(compareBaseline(after, before)).toMatchObject({ added: after, stale: before });
  });
  it("allows shifted lines and visits/social additions while rejecting new hashes and increased counts elsewhere", () => {
    const main = [
      { file: "apps/web/src/components/shell/nav.ts", line: 10, column: 5, hash: "abc" },
      { file: "apps/web/src/modules/leads/leads.tsx", line: 20, column: 5, hash: "def" },
    ];
    const addedVsMain = [
      // Shifted line in shell: same file and hash, count does not increase -> allowed
      { file: "apps/web/src/components/shell/nav.ts", line: 11, column: 5, hash: "abc" },
      // Increased count in shell: second copy of existing hash -> rejected
      { file: "apps/web/src/components/shell/nav.ts", line: 25, column: 5, hash: "abc" },
      // Brand new literal in shell -> rejected
      { file: "apps/web/src/components/shell/nav.ts", line: 15, column: 5, hash: "new_shell" },
      // Brand new literal in leads -> rejected
      { file: "apps/web/src/modules/leads/leads.tsx", line: 30, column: 5, hash: "new_leads" },
      // Brand new literal in components/ui -> rejected
      { file: "apps/web/src/components/ui/button.tsx", line: 10, column: 5, hash: "new_btn" },
      // Brand new literal in visits -> allowed
      { file: "apps/web/src/modules/visits/visits.tsx", line: 5, column: 5, hash: "new_visits" },
    ];
    const unauthorized = filterUnauthorizedExemptions(addedVsMain, main);
    expect(unauthorized).toEqual([
      { file: "apps/web/src/components/shell/nav.ts", line: 25, column: 5, hash: "abc" },
      { file: "apps/web/src/components/shell/nav.ts", line: 15, column: 5, hash: "new_shell" },
      { file: "apps/web/src/modules/leads/leads.tsx", line: 30, column: 5, hash: "new_leads" },
      { file: "apps/web/src/components/ui/button.tsx", line: 10, column: 5, hash: "new_btn" },
    ]);
  });
});
