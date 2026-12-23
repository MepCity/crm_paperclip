import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Network } from "./request";

/** Hosts the certificate of the fake service is valid for. */
export const FAKE_HOSTS = ["api.example.test", "other.example.test"] as const;
/** A public address nothing listens on: the check sees it, the socket goes to this computer. */
export const PUBLIC_ADDRESS = { address: "93.184.215.14", family: 4 } as const;

/** For tests: an https service on this computer that stands for a service of the internet. */
export async function fakeService(
  answer: (request: IncomingMessage & { text: string }, response: ServerResponse) => void,
): Promise<{ network: Network; close: () => Promise<void> }> {
  const folder = mkdtempSync(join(tmpdir(), "crm-tls-"));
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=fake"],
      ...["-addext", `subjectAltName=${FAKE_HOSTS.map((host) => `DNS:${host}`).join(",")}`],
      ...["-keyout", key, "-out", cert],
    ],
    { stdio: "ignore" },
  );
  const ca = readFileSync(cert, "utf8");
  const server = createServer({ key: readFileSync(key), cert: ca }, async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    answer(Object.assign(request, { text: Buffer.concat(chunks).toString() }), response);
  });
  rmSync(folder, { recursive: true, force: true });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    network: {
      resolve: async () => [PUBLIC_ADDRESS],
      connect: { address: "127.0.0.1", port: (server.address() as AddressInfo).port, ca },
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
