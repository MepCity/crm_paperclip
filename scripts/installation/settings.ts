import { hkdfSync } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAesGcmSecretBox,
  parseSecretBoxKeys,
  type SecretBox,
} from "../../packages/core/src/secrets/secret-box";
import type { Roots } from "./format";

export const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));

type Environment = Record<string, string | undefined>;

export interface Setting {
  name: string;
  /** `secret`: must be the same value again. `address`: belongs to the new place. `option`: a choice. */
  kind: "secret" | "address" | "option";
  note: string;
}
/** A backup holds these names and whether each had a value, never the value. */
export interface SettingState extends Setting {
  set: boolean;
}

/** Every variable that a running installation reads. A test compares the list with the code. */
export const SETTINGS: readonly Setting[] = [
  {
    name: "APP_SECRET",
    kind: "secret",
    note: "signs sessions and form tokens, finds consents and blocked addresses, opens second factors made without a key ring",
  },
  {
    name: "SECRET_BOX_KEYS",
    kind: "secret",
    note: "opens the secrets of connections and the second factors; keep every key id",
  },
  { name: "SECRET_BOX_ACTIVE_KEY_ID", kind: "secret", note: "the key that seals new secrets" },
  { name: "GMAIL_OAUTH_CLIENT_ID", kind: "secret", note: "sign-in to mailboxes" },
  { name: "GMAIL_OAUTH_CLIENT_SECRET", kind: "secret", note: "sign-in to mailboxes" },
  { name: "GMAIL_OAUTH_SCOPES", kind: "option", note: "what the mailbox sign-in asks for" },
  { name: "MAIL_TEST_RECIPIENT", kind: "option", note: "limits all mail to this one address" },
  { name: "DATABASE_URL", kind: "address", note: "identity connection; unset: embedded database" },
  { name: "CRM_DATABASE_URL", kind: "address", note: "restricted crm_app connection" },
  { name: "DATABASE_MIGRATION_URL", kind: "address", note: "crm_owner connection for migrations" },
  { name: "APP_URL", kind: "address", note: "public address; links in e-mails use it" },
  { name: "PORT", kind: "address", note: "port of the server" },
  { name: "MEP_ATTACHMENTS_DIR", kind: "address", note: "folder of the uploaded files" },
  { name: "MEP_BACKUPS_DIR", kind: "address", note: "folder of the Data Backup archives" },
  { name: "MEP_EXPORTS_DIR", kind: "address", note: "folder of the exported CSV files" },
  { name: "TRUST_PROXY", kind: "option", note: "client addresses behind a proxy" },
  { name: "ALLOW_PUBLIC_SIGNUP", kind: "option", note: "sign-up without an invitation" },
  { name: "CRM_AUTOMATION", kind: "option", note: "off: no scheduled work on this server" },
  { name: "CRM_API_DAILY_CREDIT_LIMIT", kind: "option", note: "daily API credits (default 50000)" },
  { name: "CRM_DEFAULT_LANGUAGE", kind: "option", note: "language before a person picks one" },
  { name: "CRM_DEMO_RECORDS", kind: "option", note: "sample records in new organizations" },
  { name: "DB_POOL_MAX", kind: "option", note: "database pool" },
  { name: "DB_POOL_CONNECTION_TIMEOUT_MS", kind: "option", note: "database pool" },
  { name: "DB_STATEMENT_TIMEOUT_MS", kind: "option", note: "database pool" },
  { name: "DB_IDLE_IN_TRANSACTION_TIMEOUT_MS", kind: "option", note: "database pool" },
];

export const settingStates = (env: Environment): SettingState[] =>
  SETTINGS.map((setting) => ({ ...setting, set: Boolean(env[setting.name]?.trim()) }));

/** The server runs in apps/web, so its relative folders start there. */
export function storageRoots(env: Environment): Roots {
  const web = path.join(repositoryRoot, "apps/web");
  const attachments = path.resolve(web, env.MEP_ATTACHMENTS_DIR || ".data/attachments");
  const beside = (folder: string | undefined, name: string) =>
    folder ? path.resolve(web, folder) : path.join(path.dirname(attachments), name);
  return {
    attachments,
    backups: beside(env.MEP_BACKUPS_DIR, "backups"),
    exports: beside(env.MEP_EXPORTS_DIR, "exports"),
  };
}

/** Values of the shell win over `.env.local`, as in `pnpm dev`. */
export function loadLocalSettings(): void {
  const file = path.join(repositoryRoot, ".env.local");
  if (existsSync(file)) process.loadEnvFile(file);
}

/** A known text sealed with a key: whoever has the key can prove it, the key cannot be read from it. */
export interface KeyCheck {
  setting: "APP_SECRET" | "SECRET_BOX_KEYS";
  keyId: string;
  sealed: string;
}
const PROOF = "crm installation backup";
const AAD = { organizationId: "installation", purpose: "backup-key-check" };
const APP_KEY = "app-secret";

function boxes(
  env: Environment,
): { setting: KeyCheck["setting"]; keyId: string; box: SecretBox }[] {
  const secret = env.APP_SECRET?.trim() ? env.APP_SECRET : undefined;
  const ring = env.SECRET_BOX_KEYS?.trim() ? parseSecretBoxKeys(env.SECRET_BOX_KEYS) : new Map();
  const all: [KeyCheck["setting"], string, Buffer][] = [
    ...(secret
      ? [
          [
            "APP_SECRET",
            APP_KEY,
            Buffer.from(hkdfSync("sha256", secret, "", "crm backup key check v1", 32)),
          ] as [KeyCheck["setting"], string, Buffer],
        ]
      : []),
    ...[...ring].map(
      ([id, key]) => ["SECRET_BOX_KEYS", id, key] as [KeyCheck["setting"], string, Buffer],
    ),
  ];
  return all.map(([setting, keyId, key]) => ({
    setting,
    keyId,
    box: createAesGcmSecretBox({ keys: new Map([[keyId, key]]), activeKeyId: keyId }),
  }));
}

export const makeKeyChecks = (env: Environment): KeyCheck[] =>
  boxes(env).map(({ setting, keyId, box }) => ({ setting, keyId, sealed: box.seal(PROOF, AAD) }));

/** The keys of the backup that `env` lacks or has with another value; names only. */
export function missingKeys(checks: readonly KeyCheck[], env: Environment): string[] {
  const available = boxes(env);
  return checks.flatMap((check) => {
    const box = available.find(
      ({ setting, keyId }) => setting === check.setting && keyId === check.keyId,
    )?.box;
    try {
      if (box?.open(check.sealed, AAD) === PROOF) return [];
    } catch {
      // Same name, another value.
    }
    return [check.setting === "APP_SECRET" ? check.setting : `${check.setting} (${check.keyId})`];
  });
}
