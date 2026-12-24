export function contentSecurityPolicy(apiOrigin, { frameProtection = false } = {}) {
  const socket = new URL(apiOrigin);
  socket.protocol = socket.protocol === 'https:' ? 'wss:' : 'ws:';
  const directives = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "media-src 'self' blob:",
    "worker-src 'self'",
    `connect-src 'self' ${apiOrigin} ${socket.origin}`,
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'"
  ];
  if (frameProtection) directives.push("frame-ancestors 'none'");
  return directives.join('; ');
}
