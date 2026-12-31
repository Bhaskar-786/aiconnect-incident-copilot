// Entrypoint bundled into api/index.mjs for Vercel Serverless Functions.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAppRequest } from './index.ts';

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
