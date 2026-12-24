import type { AppId } from "@crm/core/apps/model";
import {
  Bot,
  Calculator,
  Code2,
  Cpu,
  Database,
  GitBranch,
  Handshake,
  LayoutGrid,
  MessageSquare,
  Shield,
  Sliders,
  SlidersHorizontal,
  Store,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";

export interface SetupLinkItem {
  id: string;
  href?: (orgSlug: string) => string;
  disabled?: boolean;
  badge?: "sparkles" | "new";
  aliases?: string[];
}

export interface SetupCategory {
  id: string;
  /** The app it belongs to; hidden while that is not installed. */
  app?: AppId;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  items: SetupLinkItem[];
}

export const setupCategories: readonly SetupCategory[] = [
  {
    id: "general",
    icon: Sliders,
    items: [
      {
        id: "personal-settings",
        href: (slug) => `/crm/${slug}/settings/personal-settings`,
      },
      {
        id: "users",
        href: (slug) => `/crm/${slug}/settings/users`,
        aliases: ["Members"],
      },
      {
        id: "company-details",
        href: (slug) => `/crm/${slug}/settings/company-details`,
        aliases: ["Company Settings", "Organization Details"],
      },
      {
        id: "currencies",
        href: (slug) => `/crm/${slug}/settings/currencies`,
      },
      {
        id: "taxes",
        href: (slug) => `/crm/${slug}/settings/taxes`,
      },
      {
        id: "calendar-booking",
        href: (slug) => `/crm/${slug}/settings/calendar-booking`,
      },
      {
        id: "motivator",
        href: (slug) => `/crm/${slug}/settings/motivator`,
      },
      {
        id: "agents",
        disabled: true,
        badge: "sparkles",
      },
    ],
  },
  {
    id: "security-control",
    icon: Shield,
    items: [
      {
        id: "profiles",
        href: (slug) => `/crm/${slug}/settings/profiles`,
      },
      {
        id: "roles-sharing",
        href: (slug) => `/crm/${slug}/settings/roles`,
      },
      { id: "mail-addon-users", disabled: true },
      {
        id: "compliance-settings",
        href: (slug) => `/crm/${slug}/settings/compliance`,
        aliases: ["GDPR", "KVKK"],
      },
      {
        id: "territory-management",
        href: (slug) => `/crm/${slug}/settings/territories`,
      },
      { id: "trusted-domain", href: (slug) => `/crm/${slug}/settings/trusted-domain` },
      { id: "support-access", href: (slug) => `/crm/${slug}/settings/support-access` },
      { id: "sso-saml", disabled: true },
      {
        id: "security-policies",
        href: (slug) => `/crm/${slug}/settings/security-policies`,
      },
      { id: "active-directory-sync", disabled: true },
      { id: "login-history", href: (slug) => `/crm/${slug}/settings/login-history` },
      { id: "audit-log", href: (slug) => `/crm/${slug}/settings/audit-log` },
    ],
  },
  {
    id: "channels",
    icon: MessageSquare,
    items: [
      {
        id: "email",
        href: (slug) => `/crm/${slug}/settings/email-configuration`,
      },
      { id: "telephony", disabled: true },
      { id: "business-messaging", disabled: true },
      { id: "notification-sms", disabled: true },
      {
        id: "webforms",
        href: (slug) => `/crm/${slug}/settings/webforms`,
      },
      { id: "social", disabled: true },
      { id: "chat", disabled: true },
      {
        id: "portals",
        href: (slug) => `/crm/${slug}/settings/portals`,
      },
    ],
  },
  {
    id: "customization",
    icon: SlidersHorizontal,
    items: [
      {
        id: "modules-and-fields",
        href: (slug) => `/crm/${slug}/settings/modules`,
      },
      {
        id: "pipelines",
        href: (slug) => `/crm/${slug}/settings/pipelines`,
      },
      {
        id: "wizards",
        href: (slug) => `/crm/${slug}/settings/wizard`,
      },
      { id: "kiosk-studio", href: (slug) => `/crm/${slug}/settings/kiosk` },
      {
        id: "canvas",
        href: (slug) => `/crm/${slug}/settings/canvas`,
        badge: "sparkles",
      },
      {
        id: "customize-home-page",
        href: (slug) => `/crm/${slug}/settings/home-customization`,
      },
      {
        id: "translations",
        href: (slug) => `/crm/${slug}/settings/translation-settings`,
      },
      {
        id: "templates",
        href: (slug) => `/crm/${slug}/settings/templates?type=email`,
      },
      {
        id: "teamspace",
        href: (slug) => `/crm/${slug}/settings/teamspace`,
        badge: "sparkles",
      },
    ],
  },
  {
    id: "automation",
    icon: Cpu,
    items: [
      {
        id: "workflow-rules",
        href: (slug) => `/crm/${slug}/settings/workflow-rules`,
      },
      { id: "actions", href: (slug) => `/crm/${slug}/settings/actions` },
      { id: "schedules", href: (slug) => `/crm/${slug}/settings/schedules` },
      {
        id: "assignment-rules",
        href: (slug) => `/crm/${slug}/settings/assignment-rules`,
        aliases: ["Assignment", "Thresholds"],
      },
      {
        id: "scoring-rules",
        href: (slug) => `/crm/${slug}/settings/scoring-rules`,
      },
      {
        id: "cadences",
        href: (slug) => `/crm/${slug}/settings/cadences`,
      },
    ],
  },
  {
    id: "process-management",
    icon: GitBranch,
    items: [
      { id: "blueprint", href: (slug) => `/crm/${slug}/settings/blueprint` },
      {
        id: "approval-processes",
        href: (slug) => `/crm/${slug}/settings/approval-processes`,
      },
      {
        id: "review-processes",
        href: (slug) => `/crm/${slug}/settings/review-processes`,
      },
      {
        id: "connected-workflow",
        href: (slug) => `/crm/${slug}/settings/connected-workflow`,
        badge: "sparkles",
      },
    ],
  },
  {
    id: "experience-center",
    icon: LayoutGrid,
    items: [
      { id: "signals", href: (slug) => `/crm/${slug}/settings/sales-signals` },
      {
        id: "commandcenter",
        href: (slug) => `/crm/${slug}/settings/commandcenter/journey-builder`,
      },
      { id: "segmentation", href: (slug) => `/crm/${slug}/settings/segmentation` },
    ],
  },
  {
    id: "data-administration",
    icon: Database,
    items: [
      {
        id: "import",
        href: (slug) => `/crm/${slug}/settings/import-history`,
        aliases: ["Import History"],
      },
      {
        id: "export",
        href: (slug) => `/crm/${slug}/settings/export-history`,
        aliases: ["Export History"],
      },
      { id: "data-backup", href: (slug) => `/crm/${slug}/settings/data-backup` },
      { id: "remove-sample-data", href: (slug) => `/crm/${slug}/settings/remove-sample-data` },
      { id: "storage", href: (slug) => `/crm/${slug}/settings/storage` },
      {
        id: "recycle-bin",
        href: (slug) => `/crm/${slug}/settings/recycle-bin`,
      },
      { id: "admin-tools", href: (slug) => `/crm/${slug}/settings/admintools` },
      { id: "sandbox", href: (slug) => `/crm/${slug}/settings/sandbox` },
      {
        id: "copy-customization",
        href: (slug) => `/crm/${slug}/settings/copy-customization-new`,
      },
    ],
  },
  {
    id: "marketplace",
    icon: Store,
    items: [
      { id: "all-extensions", disabled: true },
      { id: "extensions", disabled: true },
      {
        id: "google-extensions",
        href: (slug) => `/crm/${slug}/settings/extensions/google`,
      },
      { id: "microsoft-extensions", disabled: true },
      { id: "extension-builder", disabled: true },
      { id: "facebook-extensions", disabled: true },
      { id: "linkedin-extensions", disabled: true },
      { id: "tiktok-extensions", disabled: true },
      { id: "quickbooks-extensions", disabled: true },
    ],
  },
  {
    id: "developer-hub",
    icon: Code2,
    items: [
      { id: "ai-agents", disabled: true, badge: "sparkles" },
      { id: "apis-sdks", href: (slug) => `/crm/${slug}/settings/api` },
      { id: "connections", href: (slug) => `/crm/${slug}/settings/connections` },
      { id: "variables", href: (slug) => `/crm/${slug}/settings/crmvariables` },
      { id: "circuits", href: (slug) => `/crm/${slug}/settings/circuits` },
      { id: "functions", href: (slug) => `/crm/${slug}/settings/functions` },
      { id: "widgets", href: (slug) => `/crm/${slug}/settings/widgets` },
      { id: "data-model", href: (slug) => `/crm/${slug}/settings/data-model` },
      { id: "ui-builder", href: (slug) => `/crm/${slug}/settings/ui-builder` },
      { id: "queries", href: (slug) => `/crm/${slug}/settings/queries` },
      { id: "client-script", href: (slug) => `/crm/${slug}/settings/client-script` },
      { id: "cloud-solutions", disabled: true },
    ],
  },
  {
    id: "smart-ai",
    icon: Bot,
    items: [
      { id: "ai-assistant-agents", disabled: true },
      { id: "data-enrichment", disabled: true },
      { id: "prediction", disabled: true },
      { id: "recommendation", disabled: true },
      { id: "communication", disabled: true },
      { id: "vision", disabled: true },
      { id: "notifications", disabled: true },
      { id: "voice-of-customer", disabled: true },
      { id: "ai-models", disabled: true },
      { id: "custom-ai-studio", disabled: true },
      { id: "competitors", disabled: true },
      { id: "usage-data", disabled: true },
    ],
  },
  {
    id: "cpq",
    icon: Calculator,
    items: [
      {
        id: "product-configurator",
        href: (slug) => `/crm/${slug}/settings/product-configurator`,
      },
      {
        id: "price-rules",
        href: (slug) => `/crm/${slug}/settings/price-rules`,
      },
      {
        id: "guided-selling",
        href: (slug) => `/crm/${slug}/settings/guided-selling`,
      },
    ],
  },
  {
    id: "prm",
    app: "prm",
    icon: Handshake,
    items: [
      {
        id: "partner-programs",
        href: (slug) => `/crm/${slug}/settings/partner-programs`,
      },
      {
        id: "partner-commissions",
        href: (slug) => `/crm/${slug}/partner-commissions`,
      },
    ],
  },
];
