export const invalidControlSelector =
  ":is(input,textarea,select,button)[aria-invalid=true]:not(:disabled)";

export function focusInvalidField(control: HTMLElement) {
  control.dataset.validationFocus = "";
  try {
    control.focus();
  } finally {
    delete control.dataset.validationFocus;
  }
  // Use the existing keyboard action and leave an already open list alone.
  if (control.matches("button[data-required][data-empty][aria-invalid=true][aria-expanded=false]"))
    control.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
}
