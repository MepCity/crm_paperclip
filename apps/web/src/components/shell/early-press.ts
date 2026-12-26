/**
 * The server's page is on the screen before its code has taken it over, and on a slow device a
 * press in between would be lost. This script stands in the document itself: it remembers the last
 * press on a control that nobody listens to yet and presses it again as soon as somebody does.
 * Links and submit buttons work without code and are left to the browser.
 *
 * React puts a `__reactFiber$…` key on an element when it starts to take it over. Until that work is
 * done, one of the element's ancestors there carries the flag 2 (placement) or 4096 (hydrating), and
 * React drops a press. page-code.spec.ts tells when a new version of React changes this.
 */
export const EARLY_PRESS_SCRIPT = `(() => {
  const CONTROLS = "button,[data-react-aria-pressable]";
  const NATIVE = "a[href],button[type=submit],input,select,textarea,label";
  const PATIENCE = 20000;
  let missed = null, waiting = null, timer = 0;
  const taken = (node) => {
    const key = Object.keys(node).find((name) => name.startsWith("__reactFiber$"));
    let fiber = key && node[key];
    if (!fiber) return false;
    for (; fiber; fiber = fiber.return) if (fiber.flags & 4098) return false;
    return true;
  };
  const control = (event) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return null;
    const node = event.target.closest(CONTROLS);
    return node && !node.closest(NATIVE) ? node : null;
  };
  const replay = () => {
    clearTimeout(timer);
    if (!waiting) return;
    const { id, path, until } = waiting;
    if (!waiting.node.isConnected && id) waiting.node = document.getElementById(id) || waiting.node;
    const { node } = waiting;
    const now = Date.now();
    if (node.isConnected && taken(node)) waiting.since ||= now;
    // The items of a collection (a tab) are drawn once more, under the same id, when their code comes.
    const settled = waiting.first !== node || !node.dataset.key || now - waiting.since > 1000;
    if (!node.isConnected || path !== location.pathname || now > until) waiting = null;
    else if (taken(node) && settled) {
      waiting = null;
      setTimeout(() => node.click());
    } else timer = setTimeout(replay, 30);
  };
  const remember = (node) => {
    waiting = { node, first: node, id: node.id, path: location.pathname, since: 0, until: Date.now() + PATIENCE };
    replay();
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
    waiting = missed = null;
    if (node && !taken(node))
      afterwards(event, () => {
        if (!taken(node)) missed = node;
      });
  }, true);
  addEventListener("click", (event) => {
    const node = control(event);
    // A pressable ignores a release whose press it did not see.
    const half = node && node === missed && node.hasAttribute("data-react-aria-pressable");
    missed = null;
    if (half) remember(node);
    else if (node && !taken(node))
      afterwards(event, () => {
        if (!taken(node)) remember(node);
      });
  }, true);
})()`;
