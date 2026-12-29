import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";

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
  const send = (message, bytes) => page.then(() => bytes
    ? port.postMessage([JSON.stringify(message), bytes], [bytes])
    : port.postMessage(JSON.stringify(message)));
  const ask = (type, request, bytes) => new Promise((resolve, reject) => {
    const id = String(++next);
    waiting.set(id, { resolve, reject });
    send({ type, id, request }, bytes);
  });
  const call = (...request) => ask("call", request);
  // The bytes move over instead of being copied. A file over the limit goes without them, and
  // the page answers why.
  const give = async (work, module, place, file) => ask(
    "file",
    [work, module, place, { name: String(file.name || "file"), type: file.type }],
    file.size > ${CLIENT_CODE_LIMITS.fileBytes} ? undefined : await file.arrayBuffer(),
  );
  const receive = ({ data }) => {
    const [text, bytes] = Array.isArray(data) ? data : [data];
    const message = JSON.parse(text);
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
    if (!message.error)
      return asked.resolve(
        bytes ? new File([bytes], message.value.name, { type: message.value.type }) : message.value,
      );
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
    attachFile: (module, id, file) => give("attach", module, id, file),
    uploadFile: (module, field, file) => give("upload", module, field, file),
    getFile: (module, id, fileId) => ask("file", ["get", module, id, fileId]),
    message: (text, tone = "info") => send({ type: "message", text: String(text), tone: String(tone) }),
    resize: (height) => send({ type: "resize", height: Number(height) }),
    close: (changed = false) => send({ type: "close", changed: Boolean(changed) }),
  });
})();
`;
