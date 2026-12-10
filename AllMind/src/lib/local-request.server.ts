/** Keep this personal app and its subscription credentials on this computer. */
export function rejectNonLocalRequest(request: Request): Response | null {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || (host && host !== url.host)) {
    return new Response("Open AllMind at http://127.0.0.1:3000.", { status: 403 });
  }
  if (
    !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    request.headers.get("origin") !== url.origin
  ) {
    return new Response("This request must come from AllMind.", { status: 403 });
  }
  return null;
}
