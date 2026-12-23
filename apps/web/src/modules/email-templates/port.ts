/** Data port for email templates: the settings screen and the picker in the compose window. */

export type TemplateVisibility = "private" | "shared" | "public";
export type TemplateSharee = { type: "user" | "role"; id: string };

export interface EmailTemplateFolder {
  id: string;
  name: string;
  isMine: boolean;
}

export interface EmailTemplateItem {
  id: string;
  name: string;
  subject: string;
  module: string;
  status: "draft" | "active";
  visibility: TemplateVisibility;
  folderId: string | null;
  createdBy: string;
  modifiedBy: string;
  modifiedAt: string;
  lastUsedAt: string | null;
  isFavorite: boolean;
  isMine: boolean;
  /** An email of a cadence or a workflow rule uses it. */
  isAssociated: boolean;
}

/** A file that is sent along with every message written from the template. */
export interface TemplateFile {
  id: string;
  name: string;
  size: number;
}

export interface EmailTemplateContent extends EmailTemplateItem {
  bodyHtml: string;
  attachments: readonly TemplateFile[];
}

export interface EmailTemplateInput {
  name: string;
  subject: string;
  bodyHtml: string;
  status: "draft" | "active";
  folderId: string | null;
  /** All attachments the template should have; without it they stay. */
  attachmentIds?: readonly string[];
}

export interface TemplateSharing {
  visibility: TemplateVisibility;
  shares: readonly (TemplateSharee & { name: string })[];
  targets: {
    users: readonly { id: string; name: string }[];
    roles: readonly { id: string; name: string }[];
  };
}

export interface MergeField {
  module: string;
  name: string;
  label: string;
}

export interface TemplatePreview {
  subject: string;
  bodyHtml: string;
  recordId: string | null;
  records: readonly { id: string; name: string }[];
}

export interface EmailTemplatesPort {
  list(): Promise<{
    templates: readonly EmailTemplateItem[];
    folders: readonly EmailTemplateFolder[];
  }>;
  get(id: string): Promise<EmailTemplateContent>;
  create(input: EmailTemplateInput & { module: string }): Promise<EmailTemplateContent>;
  update(id: string, input: Partial<EmailTemplateInput>): Promise<EmailTemplateContent>;
  clone(id: string, name: string): Promise<EmailTemplateContent>;
  remove(id: string): Promise<void>;
  setFavorite(id: string, favorite: boolean): Promise<void>;
  getSharing(id: string): Promise<TemplateSharing>;
  setSharing(
    id: string,
    sharing: { visibility: TemplateVisibility; shares: readonly TemplateSharee[] },
  ): Promise<void>;
  createFolder(name: string): Promise<EmailTemplateFolder>;
  renameFolder(id: string, name: string): Promise<void>;
  removeFolder(id: string): Promise<void>;
  listMergeFields(module: string): Promise<readonly MergeField[]>;
  preview(input: {
    module: string;
    subject: string;
    bodyHtml: string;
    recordId: string | null;
  }): Promise<TemplatePreview>;
  /** Stores a file at once; it belongs to a template only when that one is saved. */
  uploadAttachment(file: File): Promise<TemplateFile>;
  /** The body names an image `cid:<imageId>`. */
  uploadImage(file: File): Promise<{ imageId: string }>;
  readAttachment(id: string): Promise<Blob>;
  readImage(imageId: string): Promise<Blob>;
  /** The template with the record's values; without a record its fields stay as written. */
  render(id: string, record: { module: string; id: string } | null): Promise<RenderedTemplate>;
}

export interface RenderedTemplate {
  subject: string;
  bodyHtml: string;
  /** It has images or attachments, which the message needs its own copy of. */
  hasFiles: boolean;
}

/** Same list as the server's `EMAIL_TEMPLATE_MODULES`. */
export const TEMPLATE_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Events",
  "Calls",
] as const;

/** Same limits as the server's. */
export const TEMPLATE_ATTACHMENTS_MAX = 10;
export const TEMPLATE_ATTACHMENTS_MAX_BYTES = 3 * 1024 * 1024;
export const TEMPLATE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
