import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.js';
import { getDb } from '../../sqlite/schema.js';
import { seedDatabase } from '../../sqlite/seed.js';
import { handleMcpHttpRequest } from './mcp/server.js';
import { createApiRouter } from './routes/api.js';
import { orderSimulator } from './services/orderSimulator.js';

export function createApp() {
  const db = getDb();
  seedDatabase(db);
  orderSimulator.resumeActiveOrders();

  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = CONFIG.frontendUrl
    ? CONFIG.frontendUrl.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : true,
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Mcp-Session-Id'],
      exposedHeaders: ['Mcp-Session-Id'],
    })
  );
  app.use(express.json({ limit: '1mb' }));

  // REST API + eval token endpoint
  app.use('/api', createApiRouter());

  // Remote Streamable HTTP MCP endpoint
  app.all('/mcp', (req, res) => {
    void handleMcpHttpRequest(req, res);
  });

  // Serve built frontend locally when present; on Render (API-only) return JSON info
  if (fs.existsSync(CONFIG.webDistDir)) {
    app.use(express.static(CONFIG.webDistDir));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(CONFIG.webDistDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'Twiggy Genie API & MCP Server',
        healthEndpoint: '/api/health',
        mcpEndpoint: '/mcp',
        evalTokenEndpoint: 'POST /api/eval/token',
      });
    });
  }

  return app;
}

const isMainModule =
  (process.argv[1] && path.resolve(process.argv[1]).endsWith('index.js')) ||
  (process.argv[1] && path.resolve(process.argv[1]).endsWith('index.ts'));

if (isMainModule) {
  const app = createApp();
  app.listen(CONFIG.port, '0.0.0.0', () => {
    console.log(`Twiggy Genie backend listening on http://localhost:${CONFIG.port}`);
    console.log(`Remote MCP endpoint (Streamable HTTP): http://localhost:${CONFIG.port}/mcp`);
    console.log(`Eval token endpoint: POST http://localhost:${CONFIG.port}/api/eval/token`);
  });
}

