import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { commonShape, selectTools, storeUrlFor } from './tools.js';
import { USAGE_TOOL, getUsage } from './usage.js';
import {
  DEFAULT_MAX_ITEMS,
  DEFAULT_TIMEOUT_SECS,
  FieldGridError,
  STORE_URL,
  missingTokenError,
  resolveDefaultMaxCharge,
  runActor,
} from './apify.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const SERVER_INFO = { name: 'fieldgrid-mcp', version: pkg.version };

const asText = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
const asError = (message) => ({ isError: true, content: [{ type: 'text', text: message }] });

/**
 * Execute one tool call. Exported for tests: `env` and `fetchImpl` are injectable.
 */
export async function callTool(tool, args, { env = process.env, fetchImpl } = {}) {
  try {
    const token = env.APIFY_TOKEN?.trim();
    if (!token) throw missingTokenError();
    const problem = tool.validate?.(args);
    if (problem) {
      throw new FieldGridError(`${problem} See ${storeUrlFor(tool)} for the input fields.`, { code: 'BAD_INPUT' });
    }
    const result = await runActor(
      {
        slug: tool.slug,
        input: tool.buildInput(args),
        token,
        maxTotalChargeUsd: args.maxTotalChargeUsd ?? resolveDefaultMaxCharge(env),
        timeoutSecs: args.timeoutSecs ?? DEFAULT_TIMEOUT_SECS,
        limit: args.maxItems ?? DEFAULT_MAX_ITEMS,
      },
      fetchImpl,
    );
    return asText(result);
  } catch (err) {
    if (err instanceof FieldGridError) return asError(err.message);
    return asError(`Unexpected error in ${tool.name}: ${err?.message ?? err}. Catalogue: ${STORE_URL}`);
  }
}

/** Execute apify_usage. Exported for tests: `env` and `fetchImpl` are injectable. */
export async function callUsageTool(_args, { env = process.env, fetchImpl } = {}) {
  try {
    const token = env.APIFY_TOKEN?.trim();
    if (!token) throw missingTokenError();
    return asText(await getUsage({ token, defaultMaxChargeUsd: resolveDefaultMaxCharge(env) }, fetchImpl));
  } catch (err) {
    if (err instanceof FieldGridError) return asError(err.message);
    return asError(`Unexpected error in ${USAGE_TOOL.name}: ${err?.message ?? err}. Catalogue: ${STORE_URL}`);
  }
}

export function createServer({ env = process.env, fetchImpl } = {}) {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      'FieldGrid tools run paid pay-per-event Apify Actors on the user\'s Apify account (APIFY_TOKEN). ' +
      'Every call is capped by maxTotalChargeUsd (default 0.25 USD). Prefer small maxItems / limits first, ' +
      'then raise them. Actor pages and pricing: ' + STORE_URL,
  });
  const tools = selectTools(env);
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: { ...tool.shape, ...commonShape },
        annotations: {
          title: tool.title,
          readOnlyHint: false, // runs a billable Actor
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      (args) => callTool(tool, args ?? {}, { env, fetchImpl }),
    );
  }
  server.registerTool(
    USAGE_TOOL.name,
    {
      title: USAGE_TOOL.title,
      description: USAGE_TOOL.description,
      inputSchema: USAGE_TOOL.shape,
      annotations: {
        title: USAGE_TOOL.title,
        readOnlyHint: true, // reads account limits only; no Actor run, no charge
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (args) => callUsageTool(args ?? {}, { env, fetchImpl }),
  );
  return server;
}

export async function main() {
  const server = createServer();
  const toolCount = selectTools(process.env).length + 1; // + apify_usage
  await server.connect(new StdioServerTransport());
  // stdout is reserved for JSON-RPC; log to stderr only.
  console.error(
    `fieldgrid-mcp ${pkg.version} ready (${toolCount} tools)` +
      (process.env.APIFY_TOKEN ? '' : ' - warning: APIFY_TOKEN not set, tool calls will fail until it is'),
  );
}
