import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { ARGUMENTS_SOURCE } from "./arguments-source";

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
  ${ARGUMENTS_SOURCE}
  const textOf = (message) => {
    try {
      const text = isData(message) ? JSON.stringify(message) : "";
      return text.length > ${CLIENT_CODE_LIMITS.messageLength} ? "" : text;
    } catch { return ""; }
  };
  const ask = (type, request, bytes) => new Promise((resolve, reject) => {
    const id = String(++next);
    waiting.set(id, { resolve, reject });
    page.then(() => {
      const text = textOf({ type, id, request });
      // The page answers an empty request with "invalid_request", in the language of the person.
      if (!text) port.postMessage(JSON.stringify({ type, id, request: [] }));
      else if (bytes) port.postMessage([text, bytes], [bytes]);
      else port.postMessage(text);
    }).catch((error) => {
      waiting.delete(id);
      reject(error);
    });
  });
  const call = (...request) => ask("call", request);
  /** What the page does without an answer. */
  const tell = async (message, isRight) => {
    await page;
    const text = isRight ? textOf(message) : "";
    if (!text) return call();
    port.postMessage(text);
  };
  const isFile = (value) => Object.prototype.toString.call(value) === "[object File]";
  // The bytes move over instead of being copied. A file over the limit goes without them, and
  // the page answers why.
  const give = async (work, given) => {
    const [module, place, file] = given;
    if (given.length !== 3 || !isFile(file)) return ask("file", []);
    return ask(
      "file",
      [work, module, place, { name: file.name, type: file.type }],
      file.size > ${CLIENT_CODE_LIMITS.fileBytes} ? undefined : await file.arrayBuffer(),
    );
  };
  // The files go as one piece, and the message says how long each of them is.
  const write = async (given) => {
    const [mail] = given;
    if (given.length !== 1 || !isObject(mail)) return ask("mail", []);
    const files = Object.hasOwn(mail, "files") ? mail.files : [];
    if (!Array.isArray(files) || !Array.from(files).every(isFile)) return ask("mail", []);
    const about = files.map(({ name, type, size }) => ({ name, type, size }));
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
          set: (value) => tell({ type: "form", values: { [name]: value } }, true),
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
    get: (...given) => call("get", ...given),
    search: (...given) => call("search", ...given, ...(given.length === 1 ? [{}] : [])),
    create: (...given) => call("create", ...given),
    // The page tells the server what the widget started from. A record as the last argument
    // names another reading, and null says that the values are to be written over anything.
    update: (...given) => call(...(updateOf(given) ?? [])),
    attachFile: (...given) => give("attach", given),
    uploadFile: (...given) => give("upload", given),
    getFile: (...given) => ask("file", ["get", ...given]),
    composeEmail: (...given) => write(given),
    message: (text, tone = "info") => tell(
      { type: "message", text, tone },
      typeof text === "string" && text.length <= ${CLIENT_CODE_LIMITS.textLength} && TONES.includes(tone),
    ),
    resize: (height) => tell({ type: "resize", height }, typeof height === "number" && height >= 0),
    close: (changed = false) => tell({ type: "close", changed }, typeof changed === "boolean"),
  });
})();
`;
