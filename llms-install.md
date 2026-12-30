# Installing FieldGrid MCP (for AI Agents & Automated Setup)

FieldGrid provides a hosted, key-free Streamable HTTP MCP server with 20 read-only public web data tools (Google Ads Transparency Center, Apple App Store, Google Play, Shopify, Shopify App Store, Chrome Web Store, Greenhouse/Lever/Ashby ATS jobs, Y Combinator, Hacker News, and Bluesky).

## Recommended: Hosted Remote MCP (no local install, no API key)

- **Transport:** `streamable-http` (`http`)
- **URL:** `https://fg-api.viewcourier.com/mcp`
- **Free tier:** 50 tool calls/day per IP, no signup or credentials required.
- **Pro tier ($19/mo, 10,000 calls/mo):** https://fieldgrid-mcp.pages.dev/#pricing
  - Header auth: `Authorization: Bearer <YOUR_API_KEY>`
  - URL auth (for clients without custom headers): `https://fg-api.viewcourier.com/mcp?api_key=<YOUR_API_KEY>`

### Client Configurations

#### Claude Code
```bash
claude mcp add --transport http fieldgrid https://fg-api.viewcourier.com/mcp
```

#### Cursor / Windsurf / Cline (`mcpServers` JSON)
```json
{
  "mcpServers": {
    "fieldgrid": {
      "url": "https://fg-api.viewcourier.com/mcp"
    }
  }
}
```

#### VS Code (`.vscode/mcp.json`)
```json
{
  "servers": {
    "fieldgrid": {
      "type": "http",
      "url": "https://fg-api.viewcourier.com/mcp"
    }
  }
}
```

#### Gemini CLI
```bash
gemini extensions install https://github.com/fieldgridapi/fieldgrid-mcp
```

## Verification
Send a JSON-RPC `initialize` followed by `tools/list` POST request to `https://fg-api.viewcourier.com/mcp` with `Content-Type: application/json` and `Accept: application/json, text/event-stream`. It should return 20 read-only tools.
