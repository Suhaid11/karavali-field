/**
 * Transparent Firebase Auth Helper Reverse Proxy (`/__/auth/*`).
 *
 * Strictly pinned to the intended Firebase project auth helper origin
 * (`https://karavali-feild-route.firebaseapp.com`) so Option 3 same-origin
 * `authDomain` works transparently if configured and certified by the owner.
 *
 * Mounted BEFORE `express.json()` so GET, HEAD, and POST (including
 * `application/x-www-form-urlencoded` and JSON) preserve raw request bytes,
 * query strings, status codes, and multi-valued `Set-Cookie` headers.
 */

import type { Request, Response } from 'express';
import { PRODUCTION_PROJECT_ID } from './firebaseAdmin.ts';

export const DEFAULT_FIREBASE_AUTH_HELPER_ORIGIN = `https://${PRODUCTION_PROJECT_ID}.firebaseapp.com`;
const MAX_AUTH_PROXY_BODY_BYTES = 1024 * 1024; // 1MB cap

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'content-type',
  'cookie',
  'user-agent',
  'origin',
  'referer',
  'x-requested-with',
] as const;

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'transfer-encoding',
  'content-encoding',
  'connection',
  'keep-alive',
  'content-length',
]);

async function readRawRequestBody(req: Request): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_AUTH_PROXY_BODY_BYTES) {
      throw new Error('AUTH_PROXY_BODY_TOO_LARGE');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export function createFirebaseAuthHelperProxy(options?: {
  upstreamOrigin?: string;
  fetchFn?: typeof fetch;
}) {
  const upstreamOrigin = (options?.upstreamOrigin || DEFAULT_FIREBASE_AUTH_HELPER_ORIGIN).replace(/\/+$/, '');
  const fetchImpl = options?.fetchFn ?? fetch;

  return async function firebaseAuthHelperProxy(req: Request, res: Response): Promise<void> {
    try {
      const originalPath = req.originalUrl || req.url || '';
      const upstreamUrl = new URL(originalPath, `${upstreamOrigin}/`);

      if (
        upstreamUrl.origin !== upstreamOrigin ||
        !upstreamUrl.pathname.startsWith('/__/auth')
      ) {
        res.status(400).send('Invalid auth helper path.');
        return;
      }

      const forwardHeaders: Record<string, string> = {};
      for (const headerName of FORWARDED_REQUEST_HEADERS) {
        const val = req.headers[headerName];
        if (typeof val === 'string' && val.length > 0) {
          forwardHeaders[headerName] = val;
        }
      }

      const method = (req.method || 'GET').toUpperCase();
      const hasBody = method !== 'GET' && method !== 'HEAD';
      let rawBody: Buffer | undefined;
      if (hasBody) {
        try {
          const buf = await readRawRequestBody(req);
          if (buf.length > 0) {
            rawBody = buf;
          }
        } catch (err) {
          if (err instanceof Error && err.message === 'AUTH_PROXY_BODY_TOO_LARGE') {
            res.status(413).send('Auth helper request body too large.');
            return;
          }
          throw err;
        }
      }

      const upstreamResp = await fetchImpl(upstreamUrl.toString(), {
        method,
        headers: forwardHeaders,
        body: rawBody ? new Uint8Array(rawBody) : undefined,
        redirect: 'manual',
      });

      res.status(upstreamResp.status);

      // Preserve multi-valued Set-Cookie headers cleanly (avoid overwriting with single setHeader)
      const headersWithGetSetCookie = upstreamResp.headers as Headers & {
        getSetCookie?: () => string[];
      };
      const setCookies =
        typeof headersWithGetSetCookie.getSetCookie === 'function'
          ? headersWithGetSetCookie.getSetCookie()
          : [];
      if (setCookies.length > 0) {
        res.setHeader('set-cookie', setCookies);
      }

      upstreamResp.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower === 'set-cookie' && setCookies.length > 0) {
          return;
        }
        if (HOP_BY_HOP_RESPONSE_HEADERS.has(lower)) {
          return;
        }
        res.setHeader(key, value);
      });

      const responseBuffer = Buffer.from(await upstreamResp.arrayBuffer());
      res.send(responseBuffer);
    } catch {
      res.status(502).send('Firebase Auth helper proxy unavailable.');
    }
  };
}
