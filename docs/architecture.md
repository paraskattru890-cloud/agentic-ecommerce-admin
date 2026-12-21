# Architecture

```mermaid
flowchart TB
    subgraph Humans
        ADMIN[Admin / Manager / Analyst]
    end
    subgraph Agents
        EXT[External AI Agent]
        MCPCLIENT[MCP Client e.g. Claude Desktop]
    end
    subgraph App["STRIDE Agentic Admin (zero-dependency Node.js)"]
        UI[frontend/ Admin Panel<br/>Dashboard · Products · Prompt Console]
        PROMPT[Prompt Engine<br/>prompt CRUD · dashboards · up/download]
        API[backend/ REST API<br/>auth · RBAC · Excel/CSV]
        JSON[Agent JSON Layer<br/>/agent/v1/*]
        MCP[MCP Server<br/>POST /mcp + mcp-server/ stdio]
        DB[(backend/data.json<br/>products · sales · users · agents · audit)]
    end
    ADMIN --> UI --> API
    UI --> PROMPT --> API
    EXT -->|agent login + token| JSON
    EXT -->|API key| MCP
    MCPCLIENT -->|stdio| MCP
    API --> DB
    JSON --> DB
    MCP --> DB
```

**Design choices**

- One shared operations layer (`createProduct`, `updateProduct`, `runPrompt`, `callMcpTool`) powers the UI, prompt console, agent JSON API and MCP tools — so RBAC and audit logging behave identically everywhere.
- The prompt engine is deterministic (no LLM key needed for evaluation); it can be swapped for an LLM that emits the same intents.
- `.xlsx` import/export is implemented in-repo (ZIP + SpreadsheetML), so the whole project runs with `node backend/server.js` and no `npm install`.
- `backend/data.json` is the demo database, seeded by `backend/seed.js`. For production, swap the store functions for Postgres/SQLite without changing routes.
