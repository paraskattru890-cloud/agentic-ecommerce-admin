# STRIDE — Agentic E-Commerce Admin & Inventory Management System

Admin-side e-commerce inventory system for a D2C brand (modelled on Nike/Blackberrys),
built for the **Agentic E-Commerce Admin** university assessment. It is
**prompt-ready** (CRUD, uploads/downloads and dashboards by text prompt),
**agent-ready** (JSON serving + agent login/RBAC) and ships an **MCP server**
so external AI agents can use its tools directly.

**Zero dependencies** — the backend, Excel (.xlsx) import/export, prompt engine and
MCP server are all implemented in this repo. You only need Node.js ≥ 18.

## Live links
- Admin app: `http://localhost:4173` (deploy anywhere Node runs; set `PORT`)
- Agentic JSON base: `http://localhost:4173/agent/v1/`
- MCP server: `POST http://localhost:4173/mcp` + stdio server in `mcp-server/`

## Test credentials
| Who | Login | Role |
|---|---|---|
| Admin | `admin@stride.demo` / `admin123` | admin (all permissions) |
| Inventory Manager | `manager@stride.demo` / `manager123` | inventory_manager |
| Analyst | `analyst@stride.demo` / `analyst123` | analyst (read/export/dashboard) |
| Reader agent | `agent-reader` / key `demo-agent-reader-key` | agent_read |
| Manager agent | `agent-manager` / key `demo-agent-manager-key` | agent_manager |

## Run locally
```bash
node backend/server.js        # or: npm start
# open http://localhost:4173
npm test                      # end-to-end API test suite (22 checks)
node mcp-server/index.js      # MCP stdio server (backend must be running)
```
Reset demo data: `npm run seed`, then restart the server.

## What's inside
```
frontend/     Admin panel UI (dashboard, products, prompt console, Excel,
              agent JSON, MCP tester, RBAC, audit log, setup workflow)
backend/      API server, prompt engine, Excel/CSV handlers, human auth/RBAC,
              agent auth, agentic JSON endpoints, seed data
mcp-server/   MCP stdio server + sample mcp.json client configuration
sample-data/  inventory.xlsx/.csv and sales.xlsx/.csv to test imports
docs/         architecture.md · auth-rbac.md · setup-prompt.md
tests/        api-test.js — auth, RBAC, prompt CRUD/dashboard, Excel
              round-trip, agent JSON, MCP tool calls
.env.example  environment template (no real secrets)
```

## Example prompts (Prompt Console)
- `Add product "Trail Runner X" price 4999 stock 40 category Footwear`
- `Set stock of STR-004 to 80` · `Increase stock of STR-013 by 50`
- `Delete product STR-012` · `Show low stock products` · `List Footwear products`
- `Build a dashboard of sales by category` · `Show top products dashboard`
- `Download inventory as Excel` · `Upload inventory file` · `help`

## Agent JSON & MCP examples
```bash
# Agent login
curl -X POST localhost:4173/api/agent/login -H 'Content-Type: application/json' \
  -d '{"agentId":"agent-reader","apiKey":"demo-agent-reader-key"}'

# JSON serving (API key works directly too)
curl localhost:4173/agent/v1/catalog -H 'X-Api-Key: demo-agent-reader-key'
curl localhost:4173/agent/v1/summary -H 'X-Api-Key: demo-agent-reader-key'

# MCP tool call (JSON-RPC)
curl -X POST localhost:4173/mcp -H 'Content-Type: application/json' \
  -H 'X-Api-Key: demo-agent-manager-key' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"get_dashboard","arguments":{}}}'
```
MCP tools: `list_products`, `get_product`, `create_product`, `update_stock`,
`delete_product`, `get_dashboard`, `low_stock_alerts`, `run_prompt` —
each gated by the calling agent's RBAC role.

## Assessment mapping
| Brief requirement | Where |
|---|---|
| Base admin + brand data + Excel + human RBAC | Dashboard/Products views, `backend/seed.js`, Excel view |
| Prompt CRUD / uploads / downloads / dashboards | Prompt Console + `runPrompt()` in `backend/server.js` |
| Agent-ready JSON serving | `/agent/v1/catalog|inventory|sales|summary|tools` |
| Agent login & RBAC | `/api/agent/login`, `docs/auth-rbac.md` |
| MCP server with auth | `POST /mcp`, `mcp-server/index.js`, `mcp-server/mcp.json` |
| Setup prompt/workflow | `docs/setup-prompt.md`, Setup Workflow view |
| Repo hygiene | sample-data, `.env.example`, docs, tests |

## Notes
- Demo credentials and `AUTH_SECRET` default are for evaluation only — change before production.
- The prompt engine is deterministic so evaluators need no LLM API key; it can be
  replaced by an LLM emitting the same intents.
- Data lives in `backend/data.json` (seeded on first run); swap for Postgres/SQLite in production.
