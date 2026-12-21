'use strict';
/**
 * MCP server (stdio transport) for desktop MCP clients.
 * It forwards JSON-RPC messages to the backend's authenticated /mcp
 * endpoint, so RBAC is enforced by the same agent API key.
 *
 * Env: API_BASE (default http://localhost:4173)
 *      AGENT_API_KEY (default demo-agent-reader-key)
 * Run: node mcp-server/index.js
 */
const readline = require('readline');

const API_BASE = process.env.API_BASE || 'http://localhost:4173';
const API_KEY = process.env.AGENT_API_KEY || 'demo-agent-reader-key';

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return; }
  if (msg.id === undefined) return; // notification, no reply needed
  try {
    const res = await fetch(API_BASE + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY },
      body: JSON.stringify(msg),
    });
    const data = await res.json();
    process.stdout.write(JSON.stringify(data) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: msg.id,
      error: { code: -32000, message: 'Backend unreachable at ' + API_BASE + ' — start it with: node backend/server.js' },
    }) + '\n');
  }
});
