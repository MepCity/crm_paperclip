import { defaultLanguage } from "@crm/core/default-language";

/** What a request gets while the database is not ready for this version of the application. */
const RETRY_SECONDS = 15;

const page = (retrySeconds: number, [tr, en]: readonly [Words, Words]) => `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${retrySeconds}">
<title>${tr.title} · ${en.title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5;color:#1f2430}h1{font-size:1.25rem}section+section{margin-top:2rem}</style>
</head>
<body>
<section>
<h1>${tr.title}</h1>
<p>${tr.text}</p>
</section>
<section lang="en">
<h1>${en.title}</h1>
<p>${en.text}</p>
</section>
</body>
</html>
`;
interface Words {
  title: string;
  text: string;
}
const MAINTENANCE = [
  {
    title: "Bakım çalışması",
    text: "Uygulama güncelleniyor ve şu anda kullanılamıyor. Sayfa kendiliğinden yenilenir; kaydetmekte olduğunuz bir şey varsa birazdan yeniden deneyin.",
  },
  {
    title: "Down for maintenance",
    text: "The application is being updated and cannot be used right now. This page reloads by itself; if you were saving something, try again shortly.",
  },
] as const;
const TOO_MANY = [
  {
    title: "Çok fazla istek",
    text: "Kısa sürede çok fazla bağlantı isteği geldi. Sayfa kendiliğinden yenilenir.",
  },
  {
    title: "Too many requests",
    text: "Too many requests to connect came in a short time. This page reloads by itself.",
  },
] as const;

/** What a browser gets that asks for a page too often; pages cannot choose their status. */
export const tooManyResponse = (retrySeconds: number): Response =>
  new Response(page(retrySeconds, TOO_MANY), {
    status: 429,
    headers: {
      "Cache-Control": "no-store",
      "Retry-After": String(retrySeconds),
      "Content-Type": "text/html; charset=utf-8",
    },
  });

export function maintenanceResponse(request: Request): Response {
  const headers = { "Cache-Control": "no-store", "Retry-After": String(RETRY_SECONDS) };
  if (request.method === "GET" && request.headers.get("accept")?.includes("text/html"))
    return new Response(page(RETRY_SECONDS, MAINTENANCE), {
      status: 503,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  const message =
    defaultLanguage() === "en"
      ? "The application is being updated. Try again shortly."
      : "Uygulama güncelleniyor. Birazdan yeniden deneyin.";
  return Response.json(
    { code: "SERVICE_UNAVAILABLE", details: {}, message, status: "error" },
    { status: 503, headers },
  );
}
