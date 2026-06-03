import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const port = 5173;
const root = process.cwd();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
};

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url ?? "/", `http://localhost:${port}`);

    if (requestUrl.pathname === "/api/proxy") {
      const target = requestUrl.searchParams.get("target");
      if (!target) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Missing target");
        return;
      }

      const targetUrl = new URL(target);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const headers = { ...req.headers };
      delete headers.host;
      delete headers.connection;
      delete headers["content-length"];

      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: body.length ? body : undefined,
      });
      const upstreamBody = Buffer.from(await upstream.arrayBuffer());
      const responseHeaders = Object.fromEntries(upstream.headers.entries());
      responseHeaders["access-control-allow-origin"] = "*";
      res.writeHead(upstream.status, responseHeaders);
      res.end(upstreamBody);
      return;
    }

    let pathname = decodeURIComponent(requestUrl.pathname);
    if (pathname === "/") pathname = "/index.html";

    const filePath = path.join(root, pathname);
    const normalized = path.normalize(filePath);
    if (!normalized.startsWith(root)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    const data = await fs.readFile(normalized);
    const ext = path.extname(normalized).toLowerCase();
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] ?? "application/octet-stream",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`LMlink server running at http://127.0.0.1:${port}`);
});
