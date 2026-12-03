/* Server-side client for a self-hosted Hedwig instance
   (https://github.com/gabrilator/hedwig). Hedwig has no static REST API key:
   it speaks MCP (Streamable HTTP) behind OAuth. This client sends JSON-RPC
   `tools/call` to `${HEDWIG_BASE_URL}/mcp` with a bearer access token from
   the environment.

   Deliberately exposes no start, resume, test-send or inbox-reply tool:
   campaigns are created as drafts and a human starts them in Hedwig.
   Organized sends, if ever approved later, still obey
   docs/control-plane/OUTREACH-CRM-INVARIANT.md — the McCluster CRM is the
   source of truth. This adapter never sends mail. */

export const HEDWIG_ALLOWED_TOOLS = [
  'campaign_list',
  'campaign_get',
  'campaign_stats',
  'campaign_create',
  'campaign_enroll'
];

export function hedwigError(status, message, detail) {
  return Object.assign(new Error(message), { status, detail });
}

export function hedwigConfigFromEnv(env = {}) {
  const baseUrl = String(env.HEDWIG_BASE_URL || '').trim().replace(/\/+$/, '');
  const accessToken = String(env.HEDWIG_ACCESS_TOKEN || '').trim();
  if (!baseUrl || !accessToken) {
    throw hedwigError(
      503,
      'Hedwig is not configured. Set HEDWIG_BASE_URL and HEDWIG_ACCESS_TOKEN (see docs/control-plane/HEDWIG.md)',
      { code: 'HEDWIG_NOT_CONFIGURED' }
    );
  }
  return { baseUrl, accessToken };
}

export function parseRpcBody(text, contentType) {
  if (String(contentType || '').includes('text/event-stream')) {
    const data = String(text || '')
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)
      .pop();
    return data ? JSON.parse(data) : {};
  }
  return text ? JSON.parse(text) : {};
}

function tryJson(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

export async function callHedwigTool(tool, args, env, fetchImpl = fetch) {
  if (!HEDWIG_ALLOWED_TOOLS.includes(tool)) {
    throw hedwigError(400, `Tool ${tool} is not allowed`, { code: 'HEDWIG_TOOL_BLOCKED' });
  }
  const cfg = hedwigConfigFromEnv(env);
  const response = await fetchImpl(`${cfg.baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${cfg.accessToken}`
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: args }
    })
  });
  const text = await response.text();
  if (!response.ok) {
    const hint = response.status === 401 ? ' (access token expired or revoked; reconnect in Hedwig)' : '';
    throw hedwigError(502, `Hedwig responded ${response.status}${hint}`, { code: 'HEDWIG_UPSTREAM' });
  }
  let rpc;
  try {
    rpc = parseRpcBody(text, response.headers.get('content-type'));
  } catch {
    throw hedwigError(502, 'Hedwig returned an unreadable response', { code: 'HEDWIG_UPSTREAM' });
  }
  if (rpc.error) {
    throw hedwigError(502, String(rpc.error.message || 'Hedwig error'), { code: 'HEDWIG_RPC_ERROR' });
  }
  if (rpc.result?.isError) {
    throw hedwigError(502, String(rpc.result.content?.[0]?.text || 'Hedwig tool error'), { code: 'HEDWIG_TOOL_ERROR' });
  }
  return rpc.result?.structuredContent ?? tryJson(rpc.result?.content?.[0]?.text);
}
