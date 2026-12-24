/** Data port for email templates: the settings screen and the picker in the compose window. */

export type TemplateVisibility = "private" | "shared" | "public";
export type TemplateSharee = {
  type: "user" | "role" | "group";
  id: string;
  /** Only where sharing says who may change a template. */
  canEdit?: boolean;
};

/** What the list shows of any kind of template. */
export interface TemplateRow {
  id: string;
  name: string;
  module: string;
  visibility: TemplateVisibility;
  folderId: string | null;
  modifiedBy: string;
  modifiedAt: string;
  lastUsedAt: string | null;
  isFavorite: boolean;
  isMine: boolean;
}

export interface TemplateFolder {
  id: string;
  name: string;
  isMine: boolean;
}

export type EmailTemplateFolder = TemplateFolder;

export interface EmailTemplateItem extends TemplateRow {
  subject: string;
  status: "draft" | "active";
  createdBy: string;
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
  publicEdit?: boolean;
  shares: readonly (TemplateSharee & { name: string })[];
  targets: {
    users: readonly { id: string; name: string }[];
    roles: readonly { id: string; name: string }[];
    groups?: readonly { id: string; name: string }[];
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

/** What the list, its dialogs and its folders need of any kind of template. */
export interface TemplateListPort<Item extends TemplateRow> {
  list(): Promise<{ templates: readonly Item[]; folders: readonly TemplateFolder[] }>;
  update(id: string, input: { folderId: string | null }): Promise<unknown>;
  clone(id: string, name: string): Promise<unknown>;
  remove(id: string): Promise<void>;
  setFavorite(id: string, favorite: boolean): Promise<void>;
  getSharing(id: string): Promise<TemplateSharing>;
  setSharing(
    id: string,
    sharing: {
      visibility: TemplateVisibility;
      publicEdit?: boolean;
      shares: readonly TemplateSharee[];
    },
  ): Promise<void>;
  createFolder(name: string): Promise<TemplateFolder>;
  renameFolder(id: string, name: string): Promise<void>;
  removeFolder(id: string): Promise<void>;
}

export interface EmailTemplatesPort extends TemplateListPort<EmailTemplateItem> {
  get(id: string): Promise<EmailTemplateContent>;
  create(input: EmailTemplateInput & { module: string }): Promise<EmailTemplateContent>;
  update(id: string, input: Partial<EmailTemplateInput>): Promise<EmailTemplateContent>;
  clone(id: string, name: string): Promise<EmailTemplateContent>;
  listMergeFields(module: string): Promise<readonly MergeField[]>;
  /** Links through which a recipient leaves the mailings; the ready one has no name. */
  listUnsubscribeLinks(): Promise<readonly { id: string; name: string }[]>;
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

/** Same list as the server's `EMAIL_TEMPLATE_MODULES`; the made modules come on top. */
export const TEMPLATE_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Events",
  "Calls",
  "Products",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Campaigns",
  "Vendors",
  "Price_Books",
  "Cases",
  "Solutions",
  "Services__s",
  "Appointments__s",
] as const;

/** Same limits as the server's. */
export const TEMPLATE_ATTACHMENTS_MAX = 10;
export const TEMPLATE_ATTACHMENTS_MAX_BYTES = 3 * 1024 * 1024;
export const TEMPLATE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
