import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.js';
import { getDb } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { handleMcpHttpRequest } from './mcp/server.js';
import { createApiRouter } from './routes/api.js';
import { orderSimulator } from './services/orderSimulator.js';

export function createApp() {
  const db = getDb();
  seedDatabase(db);
  orderSimulator.resumeActiveOrders();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  // REST API + eval token endpoint
  app.use('/api', createApiRouter());

  // Remote Streamable HTTP MCP endpoint
  app.all('/mcp', (req, res) => {
    void handleMcpHttpRequest(req, res);
  });

  // Production React SPA static hosting
  if (fs.existsSync(CONFIG.webDistDir)) {
    app.use(express.static(CONFIG.webDistDir));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(CONFIG.webDistDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'Twiggy Genie API & MCP Server',
        mcpEndpoint: '/mcp',
        evalTokenEndpoint: 'POST /api/eval/token',
        status: 'Web UI not built yet — run npm run build:web',
      });
    });
  }

  return app;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]).endsWith('index.js')
  || process.argv[1] && path.resolve(process.argv[1]).endsWith('index.ts');

if (isMainModule) {
  const app = createApp();
  app.listen(CONFIG.port, () => {
    console.log(`Twiggy Genie server listening on http://localhost:${CONFIG.port}`);
    console.log(`Remote MCP endpoint (Streamable HTTP): http://localhost:${CONFIG.port}/mcp`);
    console.log(`Eval token endpoint: POST http://localhost:${CONFIG.port}/api/eval/token`);
  });
}

