# Auth & RBAC

## Human login
`POST /api/auth/login {email, password}` → signed bearer token (HMAC-SHA256, 8h expiry).
Passwords are stored as SHA-256 hashes in the seed data (demo only — use bcrypt/argon2 in production).

| Role | Permissions |
|---|---|
| `admin` | read, write, delete, import, export, prompt, dashboard, users |
| `inventory_manager` | read, write, import, export, prompt, dashboard |
| `analyst` | read, export, prompt, dashboard |
| `viewer` | read |

Demo users: `admin@stride.demo/admin123`, `manager@stride.demo/manager123`, `analyst@stride.demo/analyst123`.

## Agent login
`POST /api/agent/login {agentId, apiKey}` → scoped bearer token.
Agents may also call APIs directly with the `X-Api-Key` header.

| Agent | Role | Permissions |
|---|---|---|
| `agent-reader` (`demo-agent-reader-key`) | `agent_read` | read, dashboard |
| `agent-manager` (`demo-agent-manager-key`) | `agent_manager` | read, write, delete, export, dashboard, prompt |

## MCP authentication
`POST /mcp` requires `Authorization: Bearer <token>` or `X-Api-Key: <agent key>`.
Every tool declares a required permission; a read-only agent calling `delete_product`
receives a forbidden error. The stdio server (`mcp-server/index.js`) forwards to the
same endpoint with `AGENT_API_KEY`, so one policy governs both transports.

## Audit
Every login, CRUD, import/export, prompt, agent and MCP action is written to the audit
log (`GET /api/audit`, Audit Log view in the admin panel).
