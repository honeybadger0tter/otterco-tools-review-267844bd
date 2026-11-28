import { randomBytes } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { createServer, validateHeaderValue } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const loopback = "127.0.0.1";
const pagePaths = [
  "/tools",
  "/tools/mac-buy-or-rent",
  "/tools/xcode-environment",
  "/tools/llm-context-memory",
  "/tools/xcode-build-timing-diff",
  "/tools/mac-llm-benchmark-compare",
];
const workerCsp = "default-src 'none'; script-src 'self'; connect-src 'none'";
const contextCsp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const siteOrigin = "https://compute.otterco.co";
const contextPages = new Map([
  ["/compute", {
    title: "OtterCo Compute",
    description: "This local review contains the engineering tools. The public Compute site opens only if you follow the link below.",
    link: "Open the public Compute site",
  }],
  ["/compute/ai", {
    title: "OtterCo Compute for AI development",
    description: "Use the engineering tools in this review to plan your project. The public Compute site has the separate product information.",
    link: "Open the public Compute AI page",
  }],
  ["/compute/privacy", {
    title: "Privacy",
    description: "This review runs on your computer. The tools process the data you enter in your browser. The public policy opens only if you follow the link below.",
    link: "Open the public Compute privacy policy",
  }],
]);
const mediaTypes = new Map([
  [".js", "text/javascript; charset=utf-8"], [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"], [".json", "application/json; charset=utf-8"],
  [".png", "image/png"], [".webp", "image/webp"], [".avif", "image/avif"], [".ico", "image/x-icon"],
  [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".svg", "image/svg+xml"],
  [".woff", "font/woff"], [".woff2", "font/woff2"], [".ttf", "font/ttf"], [".otf", "font/otf"],
  [".wasm", "application/wasm"],
]);

function readPort(args) {
  if (args.length === 0) return 4173;
  const value = Number(args[0]);
  if (args.length !== 1 || !/^\d{1,5}$/.test(args[0]) || value < 1 || value > 65_535) {
    throw new Error("Usage: node start-review.mjs [port from 1 to 65535]");
  }
  return value;
}

async function checkedPath(root, relative, directory = false) {
  const resolved = await realpath(path.join(root, relative));
  const back = path.relative(root, resolved);
  if (!back || back === ".." || back.startsWith(".." + path.sep) || path.isAbsolute(back)) {
    throw new Error("A review file points outside its preview directory.");
  }
  const info = await stat(resolved);
  if (directory ? !info.isDirectory() : !info.isFile()) throw new Error("The review preview contains an invalid file or directory.");
  return resolved;
}

function captureNonce(html, csp) {
  const matches = [...new Set([...csp.matchAll(/'nonce-([\w+\/=-]+)'/g)].map((match) => match[1]))];
  const nonce = matches[0];
  if (matches.length !== 1 || (!html.includes('nonce="' + nonce + '"') && !html.includes("nonce='" + nonce + "'"))) {
    throw new Error("A captured page does not match its Content Security Policy nonce.");
  }
  return nonce;
}

async function loadPreview() {
  const root = await realpath(fileURLToPath(new URL("./", import.meta.url)));
  const preview = await checkedPath(root, "preview", true);
  const manifestFile = await checkedPath(preview, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
  if (!manifest || typeof manifest.commit !== "string" || !/^[a-f0-9]{7,64}$/i.test(manifest.commit) ||
      typeof manifest.pages !== "object" || !manifest.pages || Array.isArray(manifest.pages) ||
      !Array.isArray(manifest.assets) || Object.keys(manifest.pages).length !== pagePaths.length) {
    throw new Error("The review manifest is missing or invalid.");
  }

  const pageRoot = await checkedPath(preview, "pages", true);
  const fileRoot = await checkedPath(preview, "files", true);
  const pages = new Map(await Promise.all(pagePaths.map(async (route) => {
    const entry = manifest.pages[route];
    if (!entry || typeof entry.file !== "string" || !/^[\w-]+\.html$/.test(entry.file) ||
        typeof entry.csp !== "string" || !entry.csp) throw new Error("Missing captured page for " + route);
    validateHeaderValue("Content-Security-Policy", entry.csp);
    const filename = await checkedPath(pageRoot, entry.file);
    const html = await readFile(filename, "utf8");
    return [route, { html, csp: entry.csp, nonce: captureNonce(html, entry.csp) }];
  })));
  const assets = new Map(await Promise.all(manifest.assets.map(async (urlPath) => {
    if (typeof urlPath !== "string" || !urlPath.startsWith("/_next/static/") ||
        !urlPath.slice(1).split("/").every((segment) => /^[\w.@+~%\[\]-]+$/.test(segment) && segment !== "." && segment !== "..")) {
      throw new Error("The preview manifest contains an invalid asset path.");
    }
    const filename = await checkedPath(fileRoot, urlPath.slice(1));
    const contentType = mediaTypes.get(path.extname(filename).toLowerCase()) ?? "application/octet-stream";
    return [urlPath, { filename, contentType }];
  })));
  return { pages, assets };
}

function contextDocument(route, context) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<link rel="icon" href="data:,">
<title>${context.title} | Engineering tools review</title>
<style>
body { margin: 0; background: #100e17; color: #f6f0fc; color-scheme: dark; font: 1rem/1.6 system-ui, sans-serif; }
main { box-sizing: border-box; max-width: 46rem; padding: clamp(1.25rem, 6vw, 3rem); margin: 3rem auto; }
h1 { font-size: clamp(1.9rem, 5vw, 3.25rem); line-height: 1.08; }
a { display: inline-flex; align-items: center; min-height: 2.75rem; color: #d9c5ff; text-underline-offset: .2em; }
a:focus-visible { outline: 2px solid #d9c5ff; outline-offset: 4px; }
</style>
</head>
<body><main>
<a href="/tools">← Back to tools</a>
<h1>${context.title}</h1>
<p>${context.description}</p>
<a href="${siteOrigin + route}" target="_blank" rel="external noopener noreferrer">${context.link} (opens in a new tab)</a>
</main></body>
</html>`;
}

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
};

function send(req, res, status, body, contentType, extra = {}) {
  const bytes = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  res.writeHead(status, { ...headers, "Content-Type": contentType, "Content-Length": bytes.byteLength, ...extra });
  res.end(req.method === "HEAD" ? undefined : bytes);
}

const text = "text/plain; charset=utf-8";
const html = "text/html; charset=utf-8";
const workerDestinations = new Set(["worker", "sharedworker", "serviceworker"]);

function handler(port, { pages, assets }) {
  return async (req, res) => {
    if (req.headers.host !== loopback + ":" + port) {
      send(req, res, 421, "Open this review using the loopback address shown in your terminal.\n", text);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(req, res, 405, "Method not allowed.\n", text, { Allow: "GET, HEAD" });
      return;
    }

    const request = req.url ?? "";
    const queryStart = request.indexOf("?");
    const pathname = queryStart === -1 ? request : request.slice(0, queryStart);
    const page = pages.get(pathname);
    const context = contextPages.get(pathname);
    if (pathname === "/" || (queryStart !== -1 && (page || context))) {
      send(req, res, 308, "", text, { Location: pathname === "/" ? "/tools" : pathname });
      return;
    }
    if (pathname === "/robots.txt") {
      send(req, res, 200, "User-agent: *\nDisallow: /\n", text);
      return;
    }
    if (page) {
      const nonce = randomBytes(18).toString("base64");
      send(req, res, 200, page.html.replaceAll(page.nonce, nonce), html, {
        "Content-Security-Policy": page.csp.replaceAll("'nonce-" + page.nonce + "'", "'nonce-" + nonce + "'"),
      });
      return;
    }
    if (context) {
      send(req, res, 200, contextDocument(pathname, context), html, { "Content-Security-Policy": contextCsp });
      return;
    }
    const asset = assets.get(pathname);
    if (!asset) {
      send(req, res, 404, "Not found in this review.\n", text);
      return;
    }
    try {
      const bytes = await readFile(asset.filename);
      const policy = workerDestinations.has(req.headers["sec-fetch-dest"]) ? { "Content-Security-Policy": workerCsp } : {};
      send(req, res, 200, bytes, asset.contentType, policy);
    } catch {
      send(req, res, 404, "Not found in this review.\n", text);
    }
  };
}

try {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 18) throw new Error("The review requires Node.js 18 or newer.");
  const port = readPort(process.argv.slice(2));
  const preview = await loadPreview();
  createServer(handler(port, preview))
    .on("error", (error) => {
      console.error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Try node start-review.mjs ${port < 65_535 ? port + 1 : port - 1}.` : "Could not start the local review server.");
      process.exitCode = 1;
    })
    .listen(port, loopback, () => {
      console.log(`Open http://${loopback}:${port}/tools in your browser. Press Ctrl+C here to stop.`);
    });
} catch (error) {
  console.error("Could not open the review: " + error.message);
  process.exitCode = 1;
}
