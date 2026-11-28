declare class HTMLRewriter {
  on(selector: string, handler: { element(node: { setAttribute(name: string, value: string): void }): void }): this;
  transform(response: Response): Response;
}

export function securePrivateToolDocument(response: Response, usesWorker: boolean) {
  const nonce = crypto.randomUUID();
  response.headers.set("content-security-policy", [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    usesWorker ? "worker-src 'self'" : "worker-src 'none'",
    "connect-src 'none'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "));
  // Next renders only the initial shell. All visitor data is processed in the browser.
  return new HTMLRewriter()
    .on("script:not([src])", { element: (script) => script.setAttribute("nonce", nonce) })
    .transform(response);
}
