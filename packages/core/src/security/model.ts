import { z } from "zod";
import { isAddressEntry } from "./addresses";

/** Bounds of every rule. Lengths and days a person can live with; the reference shows no numbers. */
export const POLICY_LIMITS = {
  policies: 25,
  assignees: 200,
  addresses: 100,
  password: { min: 10, max: 64, required: 10, age: 365, history: 24 },
  session: { days: 30, idleMin: 5, idleMax: 1440, count: 20 },
} as const;

const whole = (min: number, max: number) => z.number().int().min(min).max(max);

export const passwordRulesSchema = z.strictObject({
  minLength: whole(POLICY_LIMITS.password.min, POLICY_LIMITS.password.max),
  mixedCase: z.boolean(),
  digits: whole(0, POLICY_LIMITS.password.required),
  specials: whole(0, POLICY_LIMITS.password.required),
  /** Days until the password has to be replaced; 0 for never. */
  maxAgeDays: whole(0, POLICY_LIMITS.password.age),
  /** How many earlier passwords may not come back. */
  history: whole(0, POLICY_LIMITS.password.history),
});
export type PasswordRules = z.infer<typeof passwordRulesSchema>;

/** Ready-made strengths. The reference has three as well; their values are our own. */
export const PASSWORD_PRESETS = {
  basic: { minLength: 10, mixedCase: false, digits: 0, specials: 0 },
  strong: { minLength: 12, mixedCase: true, digits: 1, specials: 0 },
  strict: { minLength: 14, mixedCase: true, digits: 1, specials: 1 },
} as const satisfies Record<
  string,
  Pick<PasswordRules, "minLength" | "mixedCase" | "digits" | "specials">
>;
export type PasswordPreset = keyof typeof PASSWORD_PRESETS;

export function presetOf(rules: PasswordRules): PasswordPreset | "custom" {
  const same = (key: PasswordPreset) =>
    Object.entries(PASSWORD_PRESETS[key]).every(
      ([rule, value]) => rules[rule as keyof PasswordRules] === value,
    );
  return (Object.keys(PASSWORD_PRESETS) as PasswordPreset[]).find(same) ?? "custom";
}

export const policyRulesSchema = z.strictObject({
  password: passwordRulesSchema.optional(),
  secondFactor: z.strictObject({ required: z.boolean() }).optional(),
  /**
   * One address, a network such as 192.0.2.0/24, or a range "first - last" in each entry. An
   * empty list lets people in from everywhere, whatever a later policy says.
   */
  addresses: z
    .array(z.string().trim().min(1).max(100).refine(isAddressEntry, "address"))
    .max(POLICY_LIMITS.addresses)
    .optional(),
  session: z
    .strictObject({
      /** Days after signing in, however busy the session is. */
      maxDays: whole(1, POLICY_LIMITS.session.days).optional(),
      idleMinutes: whole(POLICY_LIMITS.session.idleMin, POLICY_LIMITS.session.idleMax).optional(),
      maxSessions: whole(1, POLICY_LIMITS.session.count).optional(),
    })
    .optional(),
});
export type PolicyRules = z.infer<typeof policyRulesSchema>;
export const POLICY_PARTS = ["password", "secondFactor", "addresses", "session"] as const;
export type PolicyPart = (typeof POLICY_PARTS)[number];

export const ASSIGNEE_KINDS = ["user", "role", "role_and_subordinates", "group"] as const;
export type AssigneeKind = (typeof ASSIGNEE_KINDS)[number];
export type Assignee = { kind: AssigneeKind; id: string };

export const policyInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(""),
  assignees: z
    .array(z.strictObject({ kind: z.enum(ASSIGNEE_KINDS), id: z.uuid() }))
    .max(POLICY_LIMITS.assignees)
    .default([]),
  rules: policyRulesSchema,
});
export type PolicyInput = z.input<typeof policyInputSchema>;

export interface SecurityPolicy {
  id: string;
  name: string;
  description: string;
  /** Null for the default policy, which is for everybody and comes last. */
  position: number | null;
  assignees: Assignee[];
  rules: PolicyRules;
  updatedAt: string;
  updatedByName: string | null;
}

// ------------------------------------------------------------------- checking a password

export type PasswordFault =
  | { rule: "length"; value: number }
  | { rule: "mixedCase" }
  | { rule: "digits"; value: number }
  | { rule: "specials"; value: number }
  | { rule: "history"; value: number };

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/** The rules a password breaks, as far as the password itself tells. */
export function passwordFaults(password: string, rules: PasswordRules): PasswordFault[] {
  const faults: PasswordFault[] = [];
  if (password.length < rules.minLength) faults.push({ rule: "length", value: rules.minLength });
  if (rules.mixedCase && !(/\p{Lu}/u.test(password) && /\p{Ll}/u.test(password)))
    faults.push({ rule: "mixedCase" });
  if (count(password, /\p{Nd}/gu) < rules.digits)
    faults.push({ rule: "digits", value: rules.digits });
  if (count(password, /[^\p{L}\p{N}\s]/gu) < rules.specials)
    faults.push({ rule: "specials", value: rules.specials });
  return faults;
}

/** What the rules ask for, in the order they are checked. */
export function passwordDemands(rules: PasswordRules): PasswordFault[] {
  return [
    ...passwordFaults("", { ...rules, history: 0 }),
    ...(rules.history ? [{ rule: "history" as const, value: rules.history }] : []),
  ];
}

const strictest = (values: (number | undefined)[]) => {
  const given = values.filter((value): value is number => Boolean(value));
  return given.length ? Math.min(...given) : 0;
};

/** One password opens every organization of an account, so it has to satisfy all of them. */
export function mergePasswordRules(all: readonly PasswordRules[]): PasswordRules | null {
  if (!all.length) return null;
  const most = (key: "minLength" | "digits" | "specials" | "history") =>
    Math.max(...all.map((rules) => rules[key]));
  return {
    minLength: most("minLength"),
    mixedCase: all.some((rules) => rules.mixedCase),
    digits: most("digits"),
    specials: most("specials"),
    maxAgeDays: strictest(all.map((rules) => rules.maxAgeDays)),
    history: most("history"),
  };
}

export type SessionRules = NonNullable<PolicyRules["session"]>;
/** The same for a session, which is shared by the organizations as well. */
export function mergeSessionRules(all: readonly SessionRules[]): SessionRules {
  const limit = (key: keyof SessionRules) => strictest(all.map((rules) => rules[key])) || undefined;
  return {
    maxDays: limit("maxDays"),
    idleMinutes: limit("idleMinutes"),
    maxSessions: limit("maxSessions"),
  };
}
