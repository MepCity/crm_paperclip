import KanbanSettingsDialogDemo from "@/components/records/board/kanban-settings-dialog.demo";
import RecordBoardDemo from "@/components/records/board/record-board.demo";
import AddToCampaignsDialogDemo from "@/components/records/campaigns/add-to-campaigns-dialog.demo";
import InlineFieldEditorDemo from "@/components/records/detail/inline-field-editor.demo";
import RecordDetailDemo from "@/components/records/detail/record-detail.demo";
import RecordDetailCardsDemo from "@/components/records/detail/record-detail-cards.demo";
import StageBarDemo from "@/components/records/detail/stage-bar/stage-bar.demo";
import StatusRibbonDemo from "@/components/records/detail/status-ribbon.demo";
import TimelineHistoryDemo from "@/components/records/detail/timeline/timeline.demo";
import DraftsPageDemo from "@/components/records/drafts/drafts-page.demo";
import FieldInputDemo from "@/components/records/form/field-input.demo";
import FormErrorBannerDemo from "@/components/records/form/form-error-banner.demo";
import RecordFormAddressDemo from "@/components/records/form/record-form-address.demo";
import RecordFormLayoutDemo from "@/components/records/form/record-form-layout.demo";
import SelectUserDialogDemo from "@/components/records/form/select-user-dialog.demo";
import UnsavedChangesDialogDemo from "@/components/records/form/unsaved-changes-dialog.demo";
import ChangeOwnerDialogDemo from "@/components/records/list/change-owner-dialog.demo";
import FilterEditorsDemo from "@/components/records/list/filter-editors.demo";
import FilterPanelDemo from "@/components/records/list/filter-panel.demo";
import ListChromeDemo from "@/components/records/list/list-chrome.demo";
import MassUpdateDialogDemo from "@/components/records/list/mass-update-dialog.demo";
import RecordTableDemo from "@/components/records/list/record-table.demo";
import SelectionBarDemo from "@/components/records/list/selection-bar.demo";
import RecycleBinDemo from "@/components/records/recycle-bin/recycle-bin.demo";
import ManageTagsPageDemo from "@/components/records/tags/manage-tags-page.demo";
import AlertDemo from "@/components/ui/alert.demo";
import BadgeDemo from "@/components/ui/badge.demo";
import BreadcrumbsDemo from "@/components/ui/breadcrumbs.demo";
import ButtonDemo from "@/components/ui/button.demo";
import CardDemo from "@/components/ui/card.demo";
import CheckboxDemo from "@/components/ui/checkbox.demo";
import ComboBoxDemo from "@/components/ui/combo-box.demo";
import ConfirmDialogDemo from "@/components/ui/confirm-dialog.demo";
import DatePickerDemo from "@/components/ui/date-picker.demo";
import DialogDemo from "@/components/ui/dialog.demo";
import DisclosureDemo from "@/components/ui/disclosure.demo";
import EmptyStateDemo from "@/components/ui/empty-state.demo";
import EntryFieldDemo from "@/components/ui/entry-field.demo";
import FormDemo from "@/components/ui/form.demo";
import IconDemo from "@/components/ui/icon.demo";
import LanguageButtonsDemo from "@/components/ui/language-buttons.demo";
import LinkDemo from "@/components/ui/link.demo";
import MenuDemo from "@/components/ui/menu.demo";
import NumberFieldDemo from "@/components/ui/number-field.demo";
import PaginationDemo from "@/components/ui/pagination.demo";
import PopoverDemo from "@/components/ui/popover.demo";
import RadioGroupDemo from "@/components/ui/radio-group.demo";
import SearchableSelectDemo from "@/components/ui/searchable-select.demo";
import SelectDemo from "@/components/ui/select.demo";
import SkeletonDemo from "@/components/ui/skeleton.demo";
import SpinnerDemo from "@/components/ui/spinner.demo";
import SplitButtonDemo from "@/components/ui/split-button.demo";
import SwitchDemo from "@/components/ui/switch.demo";
import TableDemo from "@/components/ui/table.demo";
import TabsDemo from "@/components/ui/tabs.demo";
import TagEntryDemo from "@/components/ui/tag-entry.demo";
import TextAreaDemo from "@/components/ui/text-area.demo";
import TextFieldDemo from "@/components/ui/text-field.demo";
import ToastDemo from "@/components/ui/toast.demo";
import TokensDemo from "@/components/ui/tokens.demo";
import TooltipDemo from "@/components/ui/tooltip.demo";

export const demos: Record<string, React.ComponentType> = {
  "add-to-campaigns": AddToCampaignsDialogDemo,
  "recycle-bin": RecycleBinDemo,
  "record-board": RecordBoardDemo,
  "kanban-settings": KanbanSettingsDialogDemo,
  "inline-field-editor": InlineFieldEditorDemo,
  "field-input": FieldInputDemo,
  "form-error-banner": FormErrorBannerDemo,
  "record-detail": RecordDetailDemo,
  "status-ribbon": StatusRibbonDemo,
  "filter-panel": FilterPanelDemo,
  "filter-editors": FilterEditorsDemo,
  "select-user-dialog": SelectUserDialogDemo,
  "unsaved-changes-dialog": UnsavedChangesDialogDemo,
  tokens: TokensDemo,
  icon: IconDemo,
  button: ButtonDemo,
  link: LinkDemo,
  badge: BadgeDemo,
  alert: AlertDemo,
  card: CardDemo,
  "text-field": TextFieldDemo,
  "text-area": TextAreaDemo,
  "number-field": NumberFieldDemo,
  checkbox: CheckboxDemo,
  switch: SwitchDemo,
  "radio-group": RadioGroupDemo,
  "date-picker": DatePickerDemo,
  "combo-box": ComboBoxDemo,
  "searchable-select": SearchableSelectDemo,
  select: SelectDemo,
  form: FormDemo,
  dialog: DialogDemo,
  "confirm-dialog": ConfirmDialogDemo,
  disclosure: DisclosureDemo,
  menu: MenuDemo,
  table: TableDemo,
  "record-table": RecordTableDemo,
  "record-detail-cards": RecordDetailCardsDemo,
  "stage-bar": StageBarDemo,
  spinner: SpinnerDemo,
  tabs: TabsDemo,
  tooltip: TooltipDemo,
  popover: PopoverDemo,
  toast: ToastDemo,
  pagination: PaginationDemo,
  breadcrumbs: BreadcrumbsDemo,
  "empty-state": EmptyStateDemo,
  skeleton: SkeletonDemo,
  "list-chrome": ListChromeDemo,
  "selection-bar": SelectionBarDemo,
  "mass-update-dialog": MassUpdateDialogDemo,
  "change-owner-dialog": ChangeOwnerDialogDemo,
  "record-form-layout": RecordFormLayoutDemo,
  "record-form-address": RecordFormAddressDemo,
  "split-button": SplitButtonDemo,
  "timeline-history": TimelineHistoryDemo,
  drafts: DraftsPageDemo,
  "manage-tags": ManageTagsPageDemo,
  "tag-entry": TagEntryDemo,
  "entry-field": EntryFieldDemo,
  "language-buttons": LanguageButtonsDemo,
};
