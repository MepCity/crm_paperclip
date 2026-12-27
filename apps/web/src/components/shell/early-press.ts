import { RAIL_WIDTH_SCRIPT } from "./rail-width";

/**
 * The server's page is on the screen before its code has taken it over, and on a slow device what
 * a person does in between would be lost. This script stands in the document itself. It remembers
 * the last press on a control, the boxes ticked and the values entered while nobody listens yet,
 * and does the same again as soon as somebody does. Links and submit buttons work without code and
 * are left to the browser.
 *
 * React puts a `__reactFiber$…` key on an element when it starts to take it over. Until that work is
 * done, one of the element's ancestors there carries the flag 2 (placement) or 4096 (hydrating), and
 * React drops a press. page-code.spec.ts tells when a new version of React changes this.
 */
export const EARLY_PRESS_SCRIPT = `${RAIL_WIDTH_SCRIPT}
(() => {
  const TICKS = "input[type=checkbox],input[type=radio]";
  const VALUES = "input:not([type=checkbox],[type=radio],[type=file]),textarea,select";
  const NATIVE = "a[href],button[type=submit],input,select,textarea,label";
  const PATIENCE = 20000;
  const waiting = new Map();
  let missed = null, timer = 0;
  const taken = (node) => {
    const key = Object.keys(node).find((name) => name.startsWith("__reactFiber$"));
    let fiber = key && node[key];
    if (!fiber) return false;
    for (; fiber; fiber = fiber.return) if (fiber.flags & 4098) return false;
    return true;
  };
  const control = (event) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return null;
    if (event.target.matches(TICKS)) return event.target;
    const node = event.target.closest("button,[data-react-aria-pressable]");
    return node && !node.closest(NATIVE) ? node : null;
  };
  // React calls a value new when it differs from the one it noted last, so that note is made to differ.
  const again = {
    press: (node) => node.click(),
    tick: (node, { value }) => {
      if (node.checked === value) node.checked = !value;
      node.click();
    },
    enter: (node, { value }) => {
      const text = node.localName === "select" ? value : node.value || value;
      const caret = document.activeElement === node ? node.selectionStart : null;
      const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value");
      node._valueTracker?.setValue("\\0");
      set.call(node, text);
      if (caret !== null) node.setSelectionRange(caret, caret);
      node.dispatchEvent(new Event(node.localName === "select" ? "change" : "input", { bubbles: true }));
    },
  };
  const replay = () => {
    clearTimeout(timer);
    const now = Date.now();
    for (const [first, item] of waiting) {
      if (!item.node.isConnected && item.id)
        item.node = document.getElementById(item.id) || item.node;
      const { node } = item;
      const ready = node.isConnected && taken(node);
      if (ready) item.since ||= now;
      // The items of a collection (a tab) are drawn once more, under the same id, when their code comes.
      const settled = node !== first || !node.dataset.key || now - item.since > 1000;
      if (!node.isConnected || item.path !== location.pathname || now > item.until)
        waiting.delete(first);
      else if (ready && settled) {
        waiting.delete(first);
        again[item.kind](node, item);
      }
    }
    // At once after the code took over: until then a box ticked early stands unticked again.
    if (waiting.size) timer = setTimeout(replay);
  };
  const remember = (node, kind, value) => {
    waiting.delete(node);
    waiting.set(node, {
      node, kind, value, id: node.id, path: location.pathname, since: 0, until: Date.now() + PATIENCE,
    });
    clearTimeout(timer);
    timer = setTimeout(replay);
  };
  // Runs once the page's own code has had its turn: at the end of the event's way, or where that
  // code stops it. React stops the events of a part that it is still taking over.
  const afterwards = (event, check) => {
    let left = true;
    const once = () => {
      if (left) check();
      left = false;
    };
    event.stopPropagation = () => {
      once();
      Event.prototype.stopPropagation.call(event);
    };
    addEventListener(event.type, once, { once: true });
  };
  addEventListener("pointerdown", (event) => {
    const node = control(event);
    missed = null;
    for (const [first, { kind }] of waiting) if (kind === "press") waiting.delete(first);
    if (node && !taken(node))
      afterwards(event, () => {
        if (!taken(node)) missed = node;
      });
  }, true);
  addEventListener("pointerup", (event) => {
    // The control was drawn anew under the pointer, so the browser will not call this a click.
    const node = missed && control(event);
    if (!node || node === missed || !node.id || node.id !== missed.id) return;
    remember(missed, "press");
    missed = null;
  }, true);
  addEventListener("click", (event) => {
    const node = control(event);
    const tick = node?.matches(TICKS);
    // A pressable ignores a release whose press it did not see.
    const half = node && !tick && node === missed && node.hasAttribute("data-react-aria-pressable");
    missed = null;
    if (half) remember(node, "press");
    else if (node && !taken(node))
      afterwards(event, () => {
        if (!taken(node)) remember(node, tick ? "tick" : "press", node.checked);
      });
  }, true);
  for (const type of ["input", "change"])
    addEventListener(type, (event) => {
      const node = event.target;
      if (event.isTrusted && node instanceof Element && node.matches(VALUES) && !taken(node))
        afterwards(event, () => {
          if (!taken(node)) remember(node, "enter", node.value);
        });
    }, true);
})()`;
