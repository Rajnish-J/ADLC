// A harness, as far as the MCP server can tell: it calls tools over HTTP. It speaks the protocol with or without the
// SDK's older handshake, because the harnesses do not all speak the same version yet.
import { request as httpRequest } from 'node:http'
import type { Door } from '../mcp/server.js'

export const OLD_PROTOCOL = '2025-06-18'
export const NEW_PROTOCOL = '2026-07-28'

export interface RpcAnswer {
  status: number
  result?: { content?: { type: string; text: string }[]; isError?: boolean; tools?: { name: string }[] }
  error?: { code: number; message: string }
}

export async function rpc(
  door: Pick<Door, 'mcpUrl' | 'token'>,
  method: string,
  params: Record<string, unknown> = {},
  { protocol = NEW_PROTOCOL, signal }: { protocol?: string; signal?: AbortSignal } = {},
): Promise<RpcAnswer> {
  const isNew = protocol === NEW_PROTOCOL
  const response = await fetch(door.mcpUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${door.token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': protocol,
      ...(isNew ? { 'mcp-method': method, ...(params.name ? { 'mcp-name': String(params.name) } : {}) } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params: {
        ...params,
        ...(isNew
          ? {
              _meta: {
                'io.modelcontextprotocol/protocolVersion': protocol,
                'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            }
          : {}),
      },
    }),
    ...(signal ? { signal } : {}),
  })
  const text = await response.text()
  const json = response.headers.get('content-type')?.includes('event-stream')
    ? text
        .split('\n')
        .filter((line) => line.startsWith('data: ') && line.length > 6)
        .at(-1)
        ?.slice(6)
    : text
  return { status: response.status, ...(json ? (JSON.parse(json) as object) : {}) }
}

/** The text a tool answers with. */
export async function callTool(
  door: Pick<Door, 'mcpUrl' | 'token'>,
  name: string,
  args: Record<string, unknown> = {},
  options: { protocol?: string; signal?: AbortSignal } = {},
): Promise<{ text: string; isError: boolean }> {
  const { status, result, error } = await rpc(door, 'tools/call', { name, arguments: args }, options)
  if (!result) throw new Error(`${name} answered ${status}: ${error?.message ?? 'nothing'}`)
  return { text: (result.content ?? []).map(({ text }) => text).join('\n'), isError: result.isError ?? false }
}

/** A request with headers that `fetch` does not let anybody set. Gives the status. */
export function rawStatus(url: string, headers: Record<string, string>, body = '{}', method = 'POST'): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { method, headers }, (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    request.on('error', reject)
    request.end(body)
  })
}
