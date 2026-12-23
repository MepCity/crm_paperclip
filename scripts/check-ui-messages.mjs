import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

const userProps = new Set([
  "label",
  "title",
  "description",
  "message",
  "placeholder",
  "aria-label",
  "aria-description",
  "alt",
  "emptyMessage",
  "confirmLabel",
  "cancelLabel",
  "textValue",
  "errorMessage",
]);

export function scanSource(source, file = "fixture.tsx") {
  let ast;
  try {
    ast = parse(source, {
      sourceType: "module",
      plugins: ["typescript", "jsx"],
    });
  } catch {
    return [];
  }

  const hits = [];
  const add = (node, value) => {
    const text = value.replace(/\s+/g, " ").trim();
    if (!/[a-zA-Z\u00c0-\u024f]/u.test(text)) return;
    const loc = node.loc?.start;
    hits.push({
      file,
      line: loc ? loc.line : 1,
      column: loc ? loc.column + 1 : 1,
      hash: createHash("sha256").update(text).digest("hex").slice(0, 16),
    });
  };

  const getLiteralText = (node) => {
    if (!node) return null;
    if (node.type === "StringLiteral") return node.value;
    if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
      return node.quasis[0].value.raw;
    }
    return null;
  };

  // A text cut into literal pieces and glued back (`["Feed", "s"].join("")`, `"Fee" + "ds"`,
  // `${"Feed"}s`) is still a fixed user-facing text; it belongs in the catalogs.
  const splitText = (node) => {
    if (!node) return null;
    if (node.type === "StringLiteral") return node.value;
    if (node.type === "TemplateLiteral") {
      let text = node.quasis[0].value.raw;
      for (let index = 0; index < node.expressions.length; index += 1) {
        const part = splitText(node.expressions[index]);
        if (part === null) return null;
        text += part + node.quasis[index + 1].value.raw;
      }
      return text;
    }
    if (node.type === "BinaryExpression" && node.operator === "+") {
      const left = splitText(node.left);
      const right = left === null ? null : splitText(node.right);
      return right === null ? null : left + right;
    }
    if (
      node.type === "CallExpression" &&
      node.callee?.type === "MemberExpression" &&
      node.callee.property?.type === "Identifier" &&
      node.callee.property.name === "join" &&
      node.callee.object?.type === "ArrayExpression" &&
      node.callee.object.elements.length > 1 &&
      node.arguments.length <= 1
    ) {
      const separator = node.arguments.length ? splitText(node.arguments[0]) : ",";
      if (separator === null) return null;
      const parts = node.callee.object.elements.map((element) =>
        element?.type === "StringLiteral" ? element.value : null,
      );
      return parts.includes(null) ? null : parts.join(separator);
    }
    return null;
  };
  const isSplit = (node) =>
    (node.type === "TemplateLiteral" && node.expressions.length > 0) ||
    (node.type === "BinaryExpression" && node.operator === "+") ||
    node.type === "CallExpression";

  // The text for the case that nothing better is known: `known ? known.message : "Failed to load"`,
  // `message ?? "Failed to load"`. Codes and states are single words, so only sentences count.
  const fallbacks = (node) => {
    if (node?.type === "ConditionalExpression")
      return [...fallbacks(node.consequent), ...fallbacks(node.alternate)];
    if (node?.type === "LogicalExpression")
      return [...fallbacks(node.left), ...fallbacks(node.right)];
    if (node?.type === "ParenthesizedExpression" || node?.type === "TSAsExpression")
      return fallbacks(node.expression);
    const text = getLiteralText(node);
    return text !== null && /\p{L}\s+\p{L}/u.test(text) ? [node] : [];
  };

  function walk(node) {
    if (!node || typeof node !== "object") return;

    if (isSplit(node)) {
      const text = splitText(node);
      // Class lists, paths and keys glued from pieces are not texts a person reads.
      if (
        text !== null &&
        /[A-Z\u00c0-\u00de][a-z\u00df-\u024f]/u.test(text) &&
        !/[[\]{}=]/.test(text)
      ) {
        add(node, text);
        return;
      }
    }

    if (node.type === "JSXText") {
      add(node, node.value);
    } else if (node.type === "JSXAttribute") {
      const propName = node.name?.name;
      if (userProps.has(propName) && node.value) {
        if (node.value.type === "StringLiteral") {
          add(node.value, node.value.value);
        } else if (node.value.type === "JSXExpressionContainer") {
          const lit = getLiteralText(node.value.expression);
          if (lit !== null) add(node.value.expression, lit);
        }
      }
    } else if (node.type === "ObjectProperty") {
      const propName =
        node.key?.type === "Identifier"
          ? node.key.name
          : node.key?.type === "StringLiteral"
            ? node.key.value
            : null;
      if (propName && userProps.has(propName)) {
        const lit = getLiteralText(node.value);
        if (lit !== null) add(node.value, lit);
      }
    } else if (node.type === "CallExpression") {
      const calleeName =
        node.callee?.type === "Identifier"
          ? node.callee.name
          : node.callee?.type === "MemberExpression" && node.callee.property?.type === "Identifier"
            ? node.callee.property.name
            : null;
      if (calleeName && /^(toast|setError|setMessage|alert)$/.test(calleeName)) {
        for (const arg of node.arguments) {
          const lit = getLiteralText(arg);
          if (lit !== null) add(arg, lit);
        }
      }
      if (
        calleeName &&
        /^(toast|alert|messageOr|set\w*(Error|Message|Problem))$/.test(calleeName)
      ) {
        const plain = /^(toast|setError|setMessage|alert)$/.test(calleeName);
        for (const arg of node.arguments)
          if (!plain || getLiteralText(arg) === null)
            for (const text of fallbacks(arg)) add(text, getLiteralText(text));
      }
    }

    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "comments") continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item.type === "string") walk(item);
        }
      } else if (child && typeof child.type === "string") {
        walk(child);
      }
    }
  }

  walk(ast);
  return hits;
}

export function scanWorkspace(root) {
  const results = [];
  const sourceRoot = join(root, "apps/web/src");
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const file = relative(root, path).replaceAll("\\", "/");
      if (entry.isDirectory()) {
        if (!/(?:\/i18n|\/server|\/test|\/app\/api)$/.test(file)) walk(path);
      } else if (/\.tsx?$/.test(file) && !/\.(?:test|int\.test|demo)\.|fixture|\.d\.ts$/.test(file))
        results.push(...scanSource(readFileSync(path, "utf8"), file));
    }
  }
  walk(sourceRoot);
  return results.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
  );
}

export function compareBaseline(actual, baseline) {
  const id = (hit) => JSON.stringify(hit);
  const existing = new Set(baseline.map(id));
  const current = new Set(actual.map(id));
  return {
    added: actual.filter((hit) => !existing.has(id(hit))),
    stale: baseline.filter((hit) => !current.has(id(hit))),
  };
}

export const COMPLETED_MODULE_PREFIXES = [
  "apps/web/src/components/shell/",
  "apps/web/src/modules/settings-personal/",
];

export const ALLOWED_NEW_EXEMPTION_PREFIXES = [
  "apps/web/src/modules/settings-access/",
  "apps/web/src/components/members/",
  "apps/web/src/app/crm/[orgSlug]/settings/members/",
  "apps/web/src/modules/visits/",
  "apps/web/src/modules/social/",
  "apps/web/src/modules/quotes/",
  "apps/web/src/modules/invoices/",
  "apps/web/src/modules/products/",
  "apps/web/src/components/records/detail/related-quotes-card-body",
  "apps/web/src/components/records/detail/related-invoices-card-body",
  "apps/web/src/components/records/line-items/",
  "apps/web/src/components/records/print/",
  "apps/web/src/modules/approvals/",
  "apps/web/src/modules/cadences/",
  "apps/web/src/components/records/cadences/",
  "apps/web/src/components/records/journeys/",
  "apps/web/src/modules/journeys/",
  "apps/web/src/modules/ads/",
  "apps/web/src/app/crm/[orgSlug]/settings/extensions/",
  "apps/web/src/modules/settings-portals/",
  "apps/web/src/modules/external-portal/",
  "apps/web/src/app/portal/",
  "apps/web/src/app/crm/[orgSlug]/settings/portals/",
];

export function filterUnauthorizedExemptions(
  added,
  main,
  allowedPrefixes = ALLOWED_NEW_EXEMPTION_PREFIXES,
  baseline = null,
) {
  const mainCounts = new Map();
  for (const item of main) {
    const key = `${item.file}:${item.hash}`;
    mainCounts.set(key, (mainCounts.get(key) || 0) + 1);
  }

  const unmovedCounts = new Map();
  if (baseline) {
    const id = (hit) => `${hit.file}:${hit.line}:${hit.column}:${hit.hash}`;
    const mainIds = new Set(main.map(id));
    for (const item of baseline) {
      if (mainIds.has(id(item))) {
        const key = `${item.file}:${item.hash}`;
        unmovedCounts.set(key, (unmovedCounts.get(key) || 0) + 1);
      }
    }
  }

  const shiftQuota = new Map();
  for (const [key, count] of mainCounts.entries()) {
    const unmoved = unmovedCounts.get(key) || 0;
    shiftQuota.set(key, Math.max(0, count - unmoved));
  }

  return added.filter((hit) => {
    // 2. Count increase or new hash is allowed only in visits and social
    if (allowedPrefixes.some((p) => hit.file.startsWith(p))) {
      return false;
    }

    // 1. Same file:hash without count increase is a line/col shift; allowed
    const key = `${hit.file}:${hit.hash}`;
    const quota = shiftQuota.get(key) || 0;
    if (quota > 0) {
      shiftQuota.set(key, quota - 1);
      return false;
    }

    // Unauthorized: new hash or increased count in any other path
    return true;
  });
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) ===
    fileURLToPath(new URL(process.argv[1], `file://${process.cwd()}/`))
) {
  const root = process.cwd();
  const path = "scripts/ui-messages-baseline.json";
  const baselineFile = join(root, path);

  if (process.argv.includes("--write") || !existsSync(baselineFile)) {
    const hits = scanWorkspace(root);
    writeFileSync(baselineFile, `${JSON.stringify(hits, null, 2)}\n`, "utf8");
    console.log(`UI message guard: baseline written to ${path} with ${hits.length} items.`);
    process.exit(0);
  }

  const baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  // On subsequent branches the committed main baseline is authoritative; a PR
  // cannot silently grant itself extra exemptions by regenerating this file.
  let main;
  try {
    main = JSON.parse(
      execFileSync("git", ["show", `origin/main:${path}`], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  } catch {
    /* Initial adoption has no main baseline yet. */
  }
  const result = compareBaseline(scanWorkspace(root), baseline);
  const rawExpanded = main ? compareBaseline(baseline, main).added : [];
  const expanded = filterUnauthorizedExemptions(
    rawExpanded,
    main || [],
    ALLOWED_NEW_EXEMPTION_PREFIXES,
    baseline,
  );
  if (result.added.length || result.stale.length || expanded.length) {
    console.error(JSON.stringify({ ...result, unauthorizedExemptions: expanded }, null, 2));
    process.exitCode = 1;
  } else
    console.log(
      `UI message guard: ${baseline.length} existing literals; no additions or stale exemptions.`,
    );
}
