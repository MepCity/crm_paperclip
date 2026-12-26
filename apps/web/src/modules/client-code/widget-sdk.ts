/**
 * What a widget loads to talk to the page around it. It holds nothing secret and has no rights:
 * the page gives the one end of a channel to the frame it opened, and checks what comes through.
 */
export const WIDGET_SDK = `(() => {
  "use strict";
  let port = null;
  let next = 0;
  const waiting = new Map();
  let ready;
  let context;
  const page = new Promise((resolve) => { ready = resolve; });
  const send = (message) => page.then(() => port.postMessage(JSON.stringify(message)));
  const call = (...request) => new Promise((resolve, reject) => {
    const id = String(++next);
    waiting.set(id, { resolve, reject });
    send({ type: "call", id, request });
  });
  const receive = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === "page") {
      context = message.page;
      if (context.kind === "blueprint") {
        const fields = new Set(context.fields);
        context.field = (name) => fields.has(name) ? Object.freeze({
          name,
          set: (value) => send({ type: "form", values: { [name]: value } }),
        }) : null;
      }
      return ready(context);
    }
    if (message.type === "values" && context) {
      context.values = message.values;
      return;
    }
    const asked = waiting.get(message.id);
    if (!asked) return;
    waiting.delete(message.id);
    if (!message.error) return asked.resolve(message.value);
    const error = new Error(message.error.message);
    error.name = "CrmError";
    error.code = message.error.code;
    if (message.error.fields) error.fields = message.error.fields;
    asked.reject(error);
  };
  addEventListener("message", function first(event) {
    // The page of the CRM is one frame further out than the parent.
    if ((event.source !== parent && event.source !== parent.parent) || event.data !== "crm-widget" || !event.ports[0]) return;
    removeEventListener("message", first);
    port = event.ports[0];
    port.onmessage = receive;
  });
  window.crm = Object.freeze({
    page,
    get: (module, id) => call("get", module, id),
    search: (module, query) => call("search", module, query ?? {}),
    create: (module, values) => call("create", module, values),
    update: (module, id, values) => call("update", module, id, values),
    message: (text, tone = "info") => send({ type: "message", text: String(text), tone: String(tone) }),
    resize: (height) => send({ type: "resize", height: Number(height) }),
    close: (changed = false) => send({ type: "close", changed: Boolean(changed) }),
  });
})();
`;
