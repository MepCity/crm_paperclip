import { defaultLanguage } from "@crm/core/default-language";

/** What a request gets while the database is not ready for this version of the application. */
const RETRY_SECONDS = 15;

const PAGE = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${RETRY_SECONDS}">
<title>Bakım çalışması · Maintenance</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5;color:#1f2430}h1{font-size:1.25rem}section+section{margin-top:2rem}</style>
</head>
<body>
<section>
<h1>Bakım çalışması</h1>
<p>Uygulama güncelleniyor ve şu anda kullanılamıyor. Sayfa kendiliğinden yenilenir; kaydetmekte olduğunuz bir şey varsa birazdan yeniden deneyin.</p>
</section>
<section lang="en">
<h1>Down for maintenance</h1>
<p>The application is being updated and cannot be used right now. This page reloads by itself; if you were saving something, try again shortly.</p>
</section>
</body>
</html>
`;

export function maintenanceResponse(request: Request): Response {
  const headers = { "Cache-Control": "no-store", "Retry-After": String(RETRY_SECONDS) };
  if (request.method === "GET" && request.headers.get("accept")?.includes("text/html"))
    return new Response(PAGE, {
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
