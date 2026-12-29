import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { SEEN_SOURCE } from "./seen-source";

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
  const ask = (type, request, bytes) => new Promise((resolve, reject) => {
    const id = String(++next);
    waiting.set(id, { resolve, reject });
    page.then(() => {
      let text = "";
      try { text = JSON.stringify({ type, id, request }); } catch {}
      // The page gets an empty request and answers that it cannot read it, where the request is
      // no data or its text is so long that it would end the channel.
      if (!text || text.length > ${CLIENT_CODE_LIMITS.messageLength}) text = JSON.stringify({ type, id, request: [] });
      if (bytes) port.postMessage([text, bytes], [bytes]);
      else port.postMessage(text);
    }).catch((error) => {
      waiting.delete(id);
      reject(error);
    });
  });
  const call = (...request) => ask("call", request);
  ${SEEN_SOURCE}
  // The bytes move over instead of being copied. A file over the limit goes without them, and
  // the page answers why.
  const give = async (work, module, place, file) => typeof file?.arrayBuffer === "function"
    ? ask(
        "file",
        [work, module, place, { name: String(file.name || "file"), type: String(file.type || "") }],
        file.size > ${CLIENT_CODE_LIMITS.fileBytes} ? undefined : await file.arrayBuffer(),
      )
    : ask("file", []);
  // The files go as one piece, and the message says how long each of them is.
  const write = async (mail) => {
    const files = mail?.files ?? [];
    if (!Array.isArray(files) || !files.every((file) => typeof file?.arrayBuffer === "function"))
      return ask("mail", []);
    const about = files.map((file) => ({
      name: String(file.name || "file"),
      type: String(file.type || ""),
      size: file.size,
    }));
    const size = about.reduce((sum, file) => sum + file.size, 0);
    return ask(
      "mail",
      [{ ...mail, files: about }],
      size && size <= ${CLIENT_CODE_LIMITS.fileBytes} ? await new Blob(files).arrayBuffer() : undefined,
    );
  };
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
    // The page tells the server what the widget started from. A record as the last argument
    // names another reading, and null says that the values are to be written over anything.
    update: (module, id, values, seen) =>
      call("update", module, id, values, ...(seen === undefined ? [] : [{ seen: seenOf(values, seen) }])),
    attachFile: (module, id, file) => give("attach", module, id, file),
    uploadFile: (module, field, file) => give("upload", module, field, file),
    getFile: (module, id, fileId) => ask("file", ["get", module, id, fileId]),
    composeEmail: (mail) => write(mail),
    message: (text, tone = "info") => send({
      type: "message",
      text: String(text).slice(0, ${CLIENT_CODE_LIMITS.textLength}),
      tone: String(tone).slice(0, 20),
    }),
    resize: (height) => send({ type: "resize", height: Math.min(Math.max(Number(height) || 0, 0), 1e5) }),
    close: (changed = false) => send({ type: "close", changed: Boolean(changed) }),
  });
})();
`;
