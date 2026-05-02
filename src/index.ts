#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { MargintClient, MargintApiError } from './client.js'
import { TOOL_DEFINITIONS, callTool } from './tools.js'

async function main(): Promise<void> {
    const apiKey = process.env.MARGINT_API_KEY
    if (!apiKey) {
        console.error(
            'Missing MARGINT_API_KEY. Set it in your MCP client config (e.g. Claude Desktop).',
        )
        process.exit(1)
    }

    const client = new MargintClient({
        apiKey,
        baseUrl: process.env.MARGINT_API_URL,
    })

    const server = new Server(
        { name: '@margint-ai/mcp', version: '0.1.0' },
        { capabilities: { tools: {} } },
    )

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: TOOL_DEFINITIONS.map((t) => ({ ...t })),
    }))

    server.setRequestHandler(CallToolRequestSchema, async (req) => {
        try {
            return await callTool(req.params.name, req.params.arguments, client)
        } catch (err) {
            const msg =
                err instanceof MargintApiError
                    ? `Margint API ${err.status} ${err.code}: ${err.message}`
                    : err instanceof Error
                      ? err.message
                      : String(err)
            return { content: [{ type: 'text', text: msg }], isError: true }
        }
    })

    const transport = new StdioServerTransport()
    await server.connect(transport)
}

main().catch((err) => {
    console.error('margint-mcp failed to start:', err)
    process.exit(1)
})
