import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { z } from "zod";
import { isInternalAddress } from "../automation/webhook";
import { errorText, isAppError, ValidationError } from "../errors";
import { HIDDEN } from "../functions/model";
import { clean } from "../functions/values";
import {
  CONNECTION_LIMITS,
  type Connection,
  isHeaderName,
  isReservedHeader,
  type OutsideAnswer,
  type outsideRequestSchema,
  type RequestMethod,
} from "./model";

export interface Address {
  address: string;
  family: number;
}
/** The way out. Tests replace both parts; the check of the addresses stays the same. */
export interface Network {
  resolve: (host: string) => Promise<readonly Address[]>;
  /** Where the socket really goes, and which authority signs the certificate there. */
  connect?: { address: string; port: number; ca: string };
}
export const internet: Network = { resolve: (host) => lookup(host, { all: true }) };

export type ConnectionAccess = Pick<
  Connection,
  "kind" | "hosts" | "placement" | "keyName" | "userName"
> & {
  secret: string;
};

const refuse = (key: string, text: string, values?: Record<string, string | number>) =>
  new ValidationError({}, errorText(key, text, values));

/** The address a request may go to, or the reason why not. */
function allowed(raw: string, hosts: readonly string[], base?: URL): URL {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw refuse("connectionUrl", "The address is not valid.");
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password)
    throw refuse(
      "connectionHttps",
      "Only https addresses without a port, a user name or a password can be called.",
    );
  if (!hosts.includes(url.hostname))
    throw refuse("connectionHost", `The connection does not allow the host "${url.hostname}".`, {
      host: url.hostname.slice(0, 100),
    });
  url.hash = "";
  return url;
}

/** One address for the socket, after every address of the name was checked. */
async function checkedAddress(host: string, network: Network): Promise<Address> {
  const addresses = await network.resolve(host);
  const [first] = addresses;
  if (!first) throw new Error("no address");
  if (addresses.some(({ address }) => isInternalAddress(address)))
    throw refuse("connectionAddress", "The host belongs to an internal network.");
  return first;
}

/** The forms a secret can come back in when a service repeats what it was sent. */
function hideSecret({ kind, userName, secret }: ConnectionAccess) {
  const parts = secret.length >= 4 ? [secret] : [];
  if (kind === "basic") parts.push(Buffer.from(`${userName}:${secret}`).toString("base64"));
  const forms = new Set(
    parts.flatMap((part) => [
      part,
      encodeURIComponent(part),
      new URLSearchParams({ x: part }).toString().slice(2),
      JSON.stringify(part).slice(1, -1),
      Buffer.from(part).toString("base64"),
      Buffer.from(part).toString("base64").replace(/=+$/, ""),
      Buffer.from(part).toString("base64url"),
    ]),
  );
  const longestFirst = [...forms].sort((a, b) => b.length - a.length);
  return (text: string) =>
    longestFirst.reduce((result, form) => result.replaceAll(form, HIDDEN), text);
}

function signIn(url: URL, headers: Record<string, string>, access: ConnectionAccess) {
  const { kind, placement, keyName, userName, secret } = access;
  if (kind === "bearer") headers.authorization = `Bearer ${secret}`;
  else if (kind === "basic")
    headers.authorization = `Basic ${Buffer.from(`${userName}:${secret}`).toString("base64")}`;
  else if (kind === "api_key" && placement === "query") url.searchParams.set(keyName, secret);
  else if (kind === "api_key") headers[keyName.toLowerCase()] = secret;
}

/** Headers of the code. Those that decide who asks or where the request goes are not its own. */
function ownHeaders(given: Readonly<Record<string, string | number>>): Record<string, string> {
  const headers: Record<string, string> = {};
  let size = 0;
  for (const [name, raw] of Object.entries(given)) {
    const value = String(raw);
    size += name.length + value.length;
    if (!isHeaderName(name) || isReservedHeader(name) || !/^[\t\x20-\x7e]*$/.test(value))
      throw refuse("connectionHeader", `The header "${name}" cannot be sent.`, {
        name: name.slice(0, 100),
      });
    headers[name.toLowerCase()] = value;
  }
  if (size > 16_000) throw refuse("connectionHeader", `The headers are too long.`, { name: "" });
  return headers;
}

interface Sent {
  method: RequestMethod;
  url: URL;
  headers: Record<string, string>;
  body: Buffer | null;
}

function send(
  { method, url, headers, body }: Sent,
  { address, family }: Address,
  network: Network,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  const { connect } = network;
  return new Promise((resolve, reject) => {
    const request = httpsRequest(
      {
        method,
        host: url.hostname,
        servername: url.hostname,
        path: `${url.pathname}${url.search}`,
        port: connect?.port ?? 443,
        ...(connect ? { ca: connect.ca } : {}),
        agent: false,
        signal,
        headers: {
          ...headers,
          host: url.hostname,
          ...(body ? { "content-length": body.length } : {}),
        },
        // The socket goes to the address that was checked, whatever the name answers now.
        lookup: (_host, options, done) => {
          const to = connect ? { address: connect.address, family: 4 } : { address, family };
          if (options.all) done(null, [to]);
          else done(null, to.address, to.family);
        },
      },
      resolve,
    );
    request.on("error", reject);
    request.end(body ?? undefined);
  });
}

async function readText(response: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  const tooLarge = () => {
    response.destroy();
    return refuse("connectionSize", "The answer of the service is too large.");
  };
  if (Number(response.headers["content-length"]) > CONNECTION_LIMITS.answerBytes) throw tooLarge();
  const encoding = response.headers["content-encoding"];
  if (encoding && encoding !== "identity") {
    response.destroy();
    throw new Error("encoded answer");
  }
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > CONNECTION_LIMITS.answerBytes) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Lets a wait end with the time limit even when what it waits for does not listen to it. */
const within = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
};

/**
 * One request of the code of a function. It leaves from the application: the process that runs the
 * code has no network. Every hop is checked again: https, a host the connection names, and only
 * public addresses. Whatever goes wrong outside is told in our words, without the address or key.
 */
export async function requestOutside(
  access: ConnectionAccess,
  given: z.output<typeof outsideRequestSchema>,
  {
    network = internet,
    milliseconds = CONNECTION_LIMITS.milliseconds,
    redirects = CONNECTION_LIMITS.redirects,
  }: { network?: Network; milliseconds?: number; redirects?: number } = {},
): Promise<OutsideAnswer> {
  const hide = hideSecret(access);
  const headers = ownHeaders(given.headers);
  let method = given.type;
  let url = allowed(given.url, access.hosts);
  let body: Buffer | null = null;
  const parameters = Object.entries(given.parameters).map(([name, value]): [string, string] => [
    name,
    value === null ? "" : String(value),
  ]);
  if (method === "GET" || method === "DELETE")
    for (const [name, value] of parameters) url.searchParams.append(name, value);
  else if (given.body !== undefined && given.body !== null) {
    const isText = typeof given.body === "string";
    body = Buffer.from(isText ? (given.body as string) : JSON.stringify(given.body));
    headers["content-type"] ??= isText ? "text/plain; charset=utf-8" : "application/json";
  } else if (parameters.length) {
    body = Buffer.from(new URLSearchParams(parameters).toString());
    headers["content-type"] ??= "application/x-www-form-urlencoded";
  }
  const signal = AbortSignal.timeout(milliseconds);
  const first = url.hostname;
  try {
    for (let hop = 0; ; hop++) {
      const address = await within(checkedAddress(url.hostname, network), signal);
      const target = new URL(url);
      const sent = {
        "user-agent": "crm-functions",
        accept: "*/*",
        ...headers,
        "accept-encoding": "identity",
      };
      // The key is for the host the code named; a redirect to another one does not get it.
      if (url.hostname === first) signIn(target, sent, access);
      const response = await send(
        { method, url: target, headers: sent, body },
        address,
        network,
        signal,
      );
      const status = response.statusCode ?? 0;
      const { location } = response.headers;
      if (location && [301, 302, 303, 307, 308].includes(status)) {
        response.destroy();
        if (hop >= redirects)
          throw refuse("connectionRedirects", "The service redirects too often.");
        const before = url;
        url = allowed(location, access.hosts, url);
        if (status === 303 || (status < 303 && method === "POST")) {
          method = "GET";
          body = null;
          delete headers["content-type"];
        }
        // A service must not carry its key on in the address it sends us to.
        if (access.placement === "query" && before.hostname !== url.hostname)
          url.searchParams.delete(access.keyName);
        continue;
      }
      const text = hide(await readText(response));
      const type = response.headers["content-type"] ?? "";
      const shown: Record<string, string> = {};
      for (const [name, value] of Object.entries(response.headers))
        if (name !== "set-cookie" && value !== undefined) shown[name] = hide(String(value));
      return { status, headers: shown, body: clean(answered(text, type)) };
    }
  } catch (error) {
    if (isAppError(error)) throw error;
    if (signal.aborted)
      throw refuse(
        "connectionTime",
        `The service did not answer within ${milliseconds / 1000} seconds.`,
        { seconds: milliseconds / 1000 },
      );
    // The cause may name addresses of our network; nobody outside the server log needs it.
    throw refuse("connectionFailed", "The service could not be reached.");
  }
}

function answered(text: string, type: string): unknown {
  if (!/^application\/([\w.+-]+\+)?json\b/i.test(type) || !text.trim()) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
