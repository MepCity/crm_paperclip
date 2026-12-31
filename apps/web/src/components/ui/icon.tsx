import {
  Accessibility,
  Activity,
  AlarmClock,
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  BarChart3,
  Bell,
  BookOpen,
  BookUser,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleHelp,
  CircleUserRound,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Columns3,
  Contact,
  File,
  FileCheck,
  Files,
  Flag,
  Folder,
  FolderKanban,
  FolderPlus,
  Globe,
  Grid2X2Plus,
  Grid3X3,
  Handshake,
  History,
  Home,
  IdCard,
  Info,
  LayoutGrid,
  Link as LinkIcon,
  Loader2,
  Lock,
  LogOut,
  type LucideIcon,
  Mail,
  Megaphone,
  Menu,
  MessageSquare,
  Minus,
  Network,
  Newspaper,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Pin,
  Plus,
  Settings,
  ShoppingCart,
  Sparkles,
  SquareCheck,
  SquareTerminal,
  StickyNote,
  Store,
  Tag,
  Target,
  Ticket,
  Triangle,
  UserPlus,
  UserRound,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { type ComponentType, forwardRef, type SVGProps } from "react";

/** Shared line weight for every Lucide glyph; the reference icons are thin-lined. */
export const ICON_STROKE_WIDTH = 1.5;

/** Lucide glyph with the shared stroke width as default; callers may still override. */
function thin(Glyph: LucideIcon): LucideIcon {
  const Thin = forwardRef<SVGSVGElement, SVGProps<SVGSVGElement>>((props, ref) => (
    <Glyph ref={ref} strokeWidth={ICON_STROKE_WIDTH} {...props} />
  ));
  Thin.displayName = `Thin(${Glyph.displayName ?? "Icon"})`;
  return Thin as unknown as LucideIcon;
}

/** Named filter glyphs only expose `role="img"` when given an accessible name. */
function filterIconRoleProps(props: SVGProps<SVGSVGElement>) {
  const label = props["aria-label"];
  return label ? { role: "img" as const, "aria-label": label } : {};
}

/** Original filled triangles and magnifier; no reference icon assets or titles. */
function FilterChevronDown(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg viewBox="0 0 8 4.5" fill="currentColor" {...filterIconRoleProps(props)} {...rest}>
      <path d="M0 0h8L4 4.5Z" />
    </svg>
  );
}

/** Rail/product selector caret; app-shell.md › Rail/product selector (10 × 5 ink). */
function ProductCaretDown(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, style, ...rest } = props;
  return (
    <Triangle
      fill="currentColor"
      strokeWidth={0}
      viewBox="3 4 20 17"
      preserveAspectRatio="none"
      overflow="hidden"
      style={{ transform: "rotate(180deg)", ...style }}
      {...filterIconRoleProps(props)}
      {...rest}
    />
  );
}

function FilterChevronRight(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg viewBox="0 0 4.5 8" fill="currentColor" {...filterIconRoleProps(props)} {...rest}>
      <path d="M0 0v8l4.5-4Z" />
    </svg>
  );
}

function FieldEdit(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 11.5 11.5"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path
        transform="translate(-0.5 0.5) scale(1.38 1.23) translate(-1.38 0.11)"
        d="M1.38 9.66h1.1l6.07-6.07-1.1-1.1-6.07 6.07v1.1zM9.11 3.04l1.1-1.1c.28-.28.28-.74 0-1.01l-.83-.83c-.28-.28-.74-.28-1.01 0l-1.1 1.1 1.1 1.1z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Solid 45-degree pencil (tip bottom-left) used beside the board grouping select. */
function BoardEdit(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg viewBox="0 0 24 24" fill="currentColor" {...filterIconRoleProps(props)} {...rest}>
      <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25ZM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83Z" />
    </svg>
  );
}

function FilterSearch(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 13.5 13.5"
      fill="none"
      stroke="currentColor"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <circle cx="5.75" cy="5.75" r="5" strokeWidth="1.5" />
      <path d="M9.3 9.3 12.75 12.75" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Original outlined thumb, with no copied icon asset. */
function ThumbDown(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 28.5 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      {...props}
    >
      <path
        d="M22 1h5v8h-5zM22 2h-8L5 1C3 1 2 2 2 4l1 4c0 1 1 2 3 2h7l-1 3h3l5-5h2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Original outlined thumb up, with no copied icon asset. */
function ThumbUp(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 28.5 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      {...props}
    >
      <path
        d="M22 13h5V5h-5zM22 12h-8L5 13C3 13 2 12 2 10l1-4c0-1 1-2 3-2h7l-1-3h3l5 5h2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Original stopwatch outline for deal closing date badge. */
function Stopwatch(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.1"
      {...props}
    >
      <circle cx="7" cy="8" r="5.25" />
      <path d="M7 5.25V8l2 1.25" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.5 1.5h3M7 1.5V3" strokeLinecap="round" />
    </svg>
  );
}

/** Original checkmark sized to the status menu's measured ink box. */
function StatusCheck(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 10 6.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      {...props}
    >
      <path d="m0.6 3.3 2.9 2.6L9.4 0.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Original user silhouette for form placeholders and picker action. */
function RecordUser({ "aria-hidden": ariaHidden, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      {...props}
      aria-hidden={ariaHidden}
      role={ariaHidden ? undefined : "img"}
      aria-label={ariaHidden ? undefined : props["aria-label"]}
    >
      <circle cx="12" cy="7" r="4" />
      <path d="M4 22v-3a8 8 0 0 1 16 0v3M2 22h20" />
    </svg>
  );
}

/** White person silhouette for avatar placeholders; original drawing. */
function AvatarPerson(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 16 16"
      fill="currentColor"
      {...props}
    >
      <path d="M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 6.5c0-2.5 2.2-4.5 5-4.5s5 2 5 4.5H3Z" />
    </svg>
  );
}

/** Filled portrait silhouette clipped inside the record image ring.
 * record-detail.md › Portrait icon, form and header: 16 × 15.5 px head, body joined at
 * 31 px and 16 px wide there, 34 px wide at 37.5 px, merging with the ring below it. */
function RecordPortraitSilhouette(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 48 48"
      fill="currentColor"
      {...props}
    >
      <ellipse cx="24" cy="22.75" rx="8" ry="7.75" />
      <path d="M16 31h16l9 6.5L57 49H-9L7 37.5Z" />
    </svg>
  );
}

/** Filled downward caret for form picklists (8 × 5 px measured). */
function RecordFormCaret({ "aria-hidden": ariaHidden, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 8 5"
      fill="currentColor"
      {...props}
      aria-hidden={ariaHidden}
      role={ariaHidden ? undefined : "img"}
      aria-label={ariaHidden ? undefined : props["aria-label"]}
    >
      <path d="M0 0h8L4 5Z" />
    </svg>
  );
}

/** Left arrow with shaft for record header Back (ink about 16 × 13.5 px). */
function ArrowLeft(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 16 13.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path d="M15.25 6.75H0.75M0.75 6.75 4.5 0.75M0.75 6.75 4.5 12.75" />
    </svg>
  );
}

/** Record header previous/next chevron ink target 7 × 13 px in a 24 × 24 box. */
function RecordHeaderChevronLeft(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path d="M14 6.25 8.5 12 14 17.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function RecordHeaderChevronRight(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path d="M10 6.25 15.5 12 10 17.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function RecordChevron(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      {...props}
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}
function RecordCheck(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      {...props}
    >
      <path d="m3 8 3 3 7-7" />
    </svg>
  );
}

/** Dropdown panel row checkmark; record-detail.md › Dropdown panel geometry. */
function RecordPanelCheck(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 11.5 8.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path d="m0.6 4.2 2.9 2.6 7.5-7.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function RecordInfo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      {...props}
    >
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7v4M8 4v1" />
    </svg>
  );
}

/** The same mark filled, for the tooltip of a field on a record page. */
function RecordInfoFilled({ "aria-hidden": ariaHidden, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 12 12"
      fill="currentColor"
      {...props}
      aria-hidden={ariaHidden}
      role={ariaHidden ? undefined : "img"}
      aria-label={ariaHidden ? undefined : props["aria-label"]}
    >
      <path
        fillRule="evenodd"
        d="M6 0a6 6 0 1 0 0 12A6 6 0 0 0 6 0Zm-.75 5h1.5v4h-1.5ZM6 2.4a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Z"
      />
    </svg>
  );
}

/**
 * Column options menu arrows. Original drawings: the list spec measures the glyph colour
 * only, never its shape, so the shape follows the shared arrow idiom (stem plus head).
 */
function ColumnSortArrowUp(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path d="M8 13V4" />
      <path d="m4.5 7.5 3.5-3.5 3.5 3.5" />
    </svg>
  );
}

function ColumnSortArrowDown(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path d="M8 3v9" />
      <path d="m4.5 8.5 3.5 3.5 3.5-3.5" />
    </svg>
  );
}

/**
 * Create-menu row glyph. record-detail.md › Global create menu › Module list: every row starts
 * with the same plus, 7 × 7 px with about 1 px strokes, so the ink fills its whole box.
 */
function CreateRecordPlus(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 7 7"
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <path d="M0 3.5h7M3.5 0v7" />
    </svg>
  );
}

/** Original coloured geometric mark for the Projects collaboration entry. */
function ProjectsMark(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg viewBox="0 0 16 16" fill="none" {...filterIconRoleProps(props)} {...rest}>
      <rect x="1.5" y="2" width="5.5" height="5.5" rx="1.25" fill="var(--color-accent-blue)" />
      <rect x="9" y="2" width="5.5" height="5.5" rx="1.25" fill="var(--color-monogram)" />
      <rect x="1.5" y="9" width="5.5" height="5" rx="1.25" fill="var(--color-accent-amber)" />
      <rect x="9" y="9" width="5.5" height="5" rx="1.25" fill="var(--color-accent-orange)" />
    </svg>
  );
}

export type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const ThinBuilding = thin(Building2);
const ThinStore = thin(Store);
const ThinContact = thin(Contact);

function RecordLookupIcon({ module, ...props }: SVGProps<SVGSVGElement> & { module?: string }) {
  switch (module) {
    case "Accounts":
      return <ThinBuilding {...props} />;
    case "Vendors":
      return <ThinStore {...props} />;
    case "Contacts":
      return <ThinContact {...props} />;
    default:
      return <ThinBuilding {...props} />;
  }
}

export const Icons = {
  briefcase: thin(Briefcase),
  grid: thin(LayoutGrid),
  globe: thin(Globe),
  activity: thin(Activity),
  messageSquare: thin(MessageSquare),
  newspaper: thin(Newspaper),
  envelope: thin(Mail),
  phone: thin(Phone),
  recordLookup: RecordLookupIcon,
  recordUser: RecordUser,
  avatarPerson: AvatarPerson,
  recordPortraitSilhouette: RecordPortraitSilhouette,
  recordFormCaret: RecordFormCaret,
  recordChevron: RecordChevron,
  recordCheck: RecordCheck,
  inlineCheck: InlineCheck,
  recordPanelCheck: RecordPanelCheck,
  recordPanelSearch: FilterSearch,
  recordInfo: RecordInfo,
  recordInfoFilled: RecordInfoFilled,
  recordPortrait: RecordPortrait,
  thumbDown: ThumbDown,
  thumbUp: ThumbUp,
  stopwatch: Stopwatch,
  statusCheck: StatusCheck,
  filterChevronDown: FilterChevronDown,
  productCaretDown: ProductCaretDown,
  filterChevronRight: FilterChevronRight,
  filterSearch: FilterSearch,
  createRecordPlus: CreateRecordPlus,
  projectsMark: ProjectsMark,
  columnSortAsc: ColumnSortArrowUp,
  columnSortDesc: ColumnSortArrowDown,
  fieldEdit: FieldEdit,
  boardEdit: BoardEdit,
  task: thin(ClipboardCheck),
  userRound: thin(UserRound),
  building: thin(Building2),
  userPlus: thin(UserPlus),
  handshake: thin(Handshake),
  megaphone: thin(Megaphone),
  stickyNote: thin(StickyNote),
  command: thin(SquareTerminal),
  target: thin(Target),
  targetArrow: TargetArrow,
  alarmClock: thin(AlarmClock),
  files: thin(Files),
  circleUser: thin(CircleUserRound),
  wallet: thin(Wallet),
  ticket: thin(Ticket),
  bookOpen: thin(BookOpen),
  bookUser: thin(BookUser),
  clipboardList: thin(ClipboardList),
  projects: thin(FolderKanban),
  shoppingCart: thin(ShoppingCart),
  check: thin(Check),
  checkSquare: thin(SquareCheck),
  chevronUp: thin(ChevronUp),
  file: thin(File),
  fileCheck: thin(FileCheck),
  idCard: thin(IdCard),
  network: thin(Network),
  folder: thin(Folder),
  home: thin(Home),
  signOut: thin(LogOut),
  hideMenu: thin(PanelLeftClose),
  showMenu: thin(PanelLeftOpen),
  plus: thin(Plus),
  minus: thin(Minus),
  settings: thin(Settings),
  users: thin(Users),
  bell: thin(Bell),
  store: thin(Store),
  package: thin(Package),
  applications: thin(Grid3X3),
  help: thin(CircleHelp),
  pin: thin(Pin),
  history: thin(History),
  accessibility: thin(Accessibility),
  spinner: thin(Loader2),
  error: thin(AlertCircle),
  success: thin(CheckCircle2),
  info: thin(Info),
  warning: thin(AlertTriangle),
  sparkles: thin(Sparkles),
  calendar: thin(Calendar),
  clock: thin(Clock),
  chevronDown: thin(ChevronDown),
  link: thin(LinkIcon),
  arrowLeft: ArrowLeft,
  chevronLeft: thin(ChevronLeft),
  chevronRight: thin(ChevronRight),
  recordHeaderChevronLeft: RecordHeaderChevronLeft,
  recordHeaderChevronRight: RecordHeaderChevronRight,
  close: thin(X),
  filter: FilterIcon,
  filterToggle: FilterToggleIcon,
  sort: SortIcon,
  columnMenu: thin(Menu),
  list: ListIcon,
  viewTypeList: ViewTypeListIcon,
  viewTypeSplit: ViewTypeSplitIcon,
  viewTypeGrid: ViewTypeGridIcon,
  viewTypeChart: ViewTypeChartIcon,
  viewTypeConnected: ViewTypeConnectedIcon,
  viewTypeCards: ViewTypeCardsIcon,
  viewTypeArrow: ViewTypeArrowIcon,
  settingsSliders: SettingsSlidersIcon,
  columns: thin(Columns3),
  eye: EyeIcon,
  eyeOff: EyeOffIcon,
  refresh: RefreshIcon,
  ellipsis: EllipsisIcon,
  timelinePencil: TimelinePencilIcon,
  timelineGeneric: TimelineGenericIcon,
  tablePlus: TablePlusIcon,
  tableChevronDown: TableChevronDownIcon,
  diagonalExpand: DiagonalExpandIcon,
  recordTag: thin(Tag),
  lock: thin(Lock),
  barChart: thin(BarChart3),
  reports: ReportsIcon,
  folderPlus: thin(FolderPlus),
  gridPlus: thin(Grid2X2Plus),
  flag: thin(Flag),
};

/** Original silhouette, kept inline rather than adding an image asset. */
function RecordPortrait(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 48 48"
      fill="currentColor"
      {...props}
    >
      <circle cx="24" cy="17" r="9" />
      <path d="M7 46v-7c0-9 7-15 17-15s17 6 17 15v7Z" />
    </svg>
  );
}

// Original line drawings for the list chrome; no reference icon assets are used.
function ListGlyph({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      {...filterIconRoleProps(props)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {children}
    </svg>
  );
}
function TargetArrow(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <Target x="0" y="5" width="19" height="19" strokeWidth="2.1" />
      <ArrowDownLeft x="8" y="0" width="16" height="16" strokeWidth="2.5" />
    </ListGlyph>
  );
}
/** Bars inside a rounded frame, for Reports. */
function ReportsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M8 16.5V12M12 16.5v-9M16 16.5V10" />
    </ListGlyph>
  );
}
function FilterIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M3 5h18l-7 8v5l-4 2v-7Z" />
    </ListGlyph>
  );
}
function SortIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M6 4v16m-3-3 3 3 3-3M18 20V4m-3 3 3-3 3 3" />
    </ListGlyph>
  );
}
function ListIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M9 6h12M9 12h12M9 18h12" />
      <path d="M3 6h1M3 12h1M3 18h1" strokeWidth="3" />
    </ListGlyph>
  );
}

/** View Settings: two horizontal sliders without a frame, drawn in the inherited text colour. */
function SettingsSlidersIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M3 8.5h5M12 8.5h9M3 15.5h9M16 15.5h5" />
      <circle cx="10" cy="8.5" r="2" />
      <circle cx="14" cy="15.5" r="2" />
    </ListGlyph>
  );
}

/** View Mode: an eye with a pupil, same 24 box and stroke as the other list glyphs. */
function EyeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M2.75 12.5C5.5 8.75 8.5 7 12 7s6.5 1.75 9.25 5.5C18.5 16.25 15.5 18 12 18s-6.5-1.75-9.25-5.5Z" />
      <circle cx="12" cy="12.4" r="2.6" />
    </ListGlyph>
  );
}
/** The same eye, struck through. */
function EyeOffIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M2.75 12.5C5.5 8.75 8.5 7 12 7s6.5 1.75 9.25 5.5C18.5 16.25 15.5 18 12 18s-6.5-1.75-9.25-5.5Z" />
      <circle cx="12" cy="12.4" r="2.6" />
      <path d="M4.5 20 19.5 5" />
    </ListGlyph>
  );
}
function RefreshIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" />
    </ListGlyph>
  );
}
function EllipsisIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="M5 12h.1M12 12h.1M19 12h.1" strokeWidth={props.strokeWidth ?? "3"} />
    </ListGlyph>
  );
}

function TimelinePencilIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <path d="m14.5 5.5-2 2 4 4 2-2-4-4Z" />
      <path d="M7 13 5 19l6-2 7.5-7.5-4-4L7 13Z" />
    </ListGlyph>
  );
}

function TimelineGenericIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <ListGlyph {...props}>
      <circle cx="12" cy="12" r="4" />
    </ListGlyph>
  );
}

/** Original detail-inline check, sized to the measured option/checkmark role. */
function InlineCheck(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label={props["aria-label"]}
      viewBox="0 0 12 9"
      fill="none"
      stroke="currentColor"
      strokeWidth="0.75"
      {...props}
    >
      <path d="m0.5 5.5 3.5 3 7.5-8" />
    </svg>
  );
}

/**
 * Outline glyphs whose viewBox is the ink box itself, so the painted area is the element box.
 * The measured size is applied by the call site. Original line drawings; no reference assets.
 */
function InkGlyph({ viewBox, children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative; the element box is the measured ink box
    <svg
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {children}
    </svg>
  );
}

/** Advanced-filter toggle funnel: ink box 15 × 16 px, outline drawing. */
function FilterToggleIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 15 16" {...props}>
      <path d="M1.25 2C1.25 1.45 1.7 1 2.25 1h10.5c.55 0 1 .45 1 1 0 .35-.15.7-.45 1L9.25 7.75c-.3.35-.5.8-.5 1.25v5c0 .55-.45 1-1 1h-.5c-.55 0-1-.45-1-1V9c0-.45-.2-.9-.5-1.25L1.7 3c-.3-.3-.45-.65-.45-1Z" />
    </InkGlyph>
  );
}

/** View type, bulleted list: ink box 15.5 × 15.5 px, outline drawing. */
function ViewTypeListIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 15.5 15.5" {...props}>
      <path d="M2 2.5h.01M2 7.75h.01M2 13h.01" strokeWidth="2.5" />
      <path d="M5.75 2.5h8M5.75 7.75h8M5.75 13h8" />
    </InkGlyph>
  );
}

/** View type, two columns split vertically: ink box 16 × 16 px, outline drawing. */
function ViewTypeSplitIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 16 16" {...props}>
      <rect x="1" y="1" width="6" height="14" rx="1.5" />
      <rect x="9" y="1" width="6" height="9" rx="1.5" />
    </InkGlyph>
  );
}

/** View type, grid of four cells: ink box 16 × 16 px, outline drawing. */
function ViewTypeGridIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 16 16" {...props}>
      <rect x="1" y="1" width="14" height="14" rx="1.5" />
      <path d="M5.5 1v14M1 5.5h14" />
    </InkGlyph>
  );
}

/** View type, pie chart with one slice cut: ink box 15 × 15 px, outline drawing. */
function ViewTypeChartIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 15 15" {...props}>
      <circle cx="7.5" cy="7.5" r="6.5" />
      <path d="M7.5 1v6.5h6.5M7.5 7.5l4.6 4.6" />
    </InkGlyph>
  );
}

/** View type, connected blocks: ink box 17 × 13 px, outline drawing. */
function ViewTypeConnectedIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 17 13" {...props}>
      <path d="M1.25 1.5v7.5a1.75 1.75 0 0 0 1.75 1.75H8" />
      <rect x="4.75" y="1" width="6.5" height="4.5" rx="1.5" />
      <rect x="8" y="7.25" width="7.75" height="4.5" rx="1.5" />
    </InkGlyph>
  );
}

/** View type, stacked cards: ink box 16 × 15.5 px, outline drawing. */
function ViewTypeCardsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 16 15.5" {...props}>
      <rect x="1" y="1.25" width="14" height="5.5" rx="1.5" />
      <rect x="1" y="8.75" width="14" height="5.5" rx="1.5" />
    </InkGlyph>
  );
}

/** View type switcher overflow arrow: ink box 11 × 6.5 px, outline drawing. */
function ViewTypeArrowIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <InkGlyph viewBox="0 0 11 6.5" {...props}>
      <path d="M1.25 1.25L5.5 5.25L9.75 1.25" />
    </InkGlyph>
  );
}

/** Related-list upper control, table with plus: ink box 16 × 16 px. */
function TablePlusIcon(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <rect x="1.5" y="1.5" width="13" height="13" rx="1.5" />
      <line x1="1.5" y1="5.5" x2="14.5" y2="5.5" />
      <line x1="6.5" y1="5.5" x2="6.5" y2="14.5" />
      <line x1="10.5" y1="8" x2="10.5" y2="12" />
      <line x1="8.5" y1="10" x2="12.5" y2="10" />
    </svg>
  );
}

/** Record-picker table mark (AF-11.4): the same table frame with a down arrow instead of a plus. */
function TableChevronDownIcon(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <rect x="1.5" y="1.5" width="13" height="13" rx="1.5" />
      <line x1="1.5" y1="5.5" x2="14.5" y2="5.5" />
      <line x1="6.5" y1="5.5" x2="6.5" y2="14.5" />
      <polyline points="9,8.5 11,10.5 13,8.5" />
    </svg>
  );
}

/** Related-list upper control, diagonal expand arrows: ink box 16 × 16 px. */
function DiagonalExpandIcon(props: SVGProps<SVGSVGElement>) {
  const { "aria-label": _label, ...rest } = props;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative unless aria-label is provided
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...filterIconRoleProps(props)}
      {...rest}
    >
      <polyline points="10 1.5 14.5 1.5 14.5 6" />
      <line x1="14.5" y1="1.5" x2="9" y2="7" />
      <polyline points="6 14.5 1.5 14.5 1.5 10" />
      <line x1="1.5" y1="14.5" x2="7" y2="9" />
    </svg>
  );
}
