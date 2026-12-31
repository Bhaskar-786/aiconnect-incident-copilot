// Unified Vercel Serverless Function handling /api/mcp, /api/state, /api/reset,
// /mcp/server-card, and /.well-known/ai-catalog.json in a single Node.js instance.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAppRequest } from '../server/index.ts';

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    await handleAppRequest(request, response, { serveStaticFallback: false });
  } catch (error) {
    console.error(error);
    if (!response.headersSent) {
      response.writeHead(500).end();
    }
  }
}
