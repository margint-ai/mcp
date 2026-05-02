import { z } from 'zod'
import { MargintClient } from './client.js'

const MAX_ROWS = 100

const rangeSchema = z.enum(['7d', '30d', '90d']).optional()

const listCustomersInput = z.object({
    range: rangeSchema,
    features: z.array(z.string()).optional(),
})

const getCustomerInput = z.object({
    externalId: z.string().min(1),
    range: rangeSchema,
})

const overviewInput = z.object({
    range: rangeSchema,
})

const checkBudgetInput = z.object({
    customer: z.string().min(1),
    feature: z.string().optional(),
})

export const TOOL_DEFINITIONS = [
    {
        name: 'margint_list_customers',
        description:
            'List tracked customers with AI cost, MRR, and margin over a rolling window. ' +
            'Returns at most 100 rows, sorted worst-margin first. Use this to answer ' +
            'questions like "which customers are losing me money?" Optional feature filter ' +
            'narrows the cost calculation to specific features.',
        inputSchema: {
            type: 'object',
            properties: {
                range: {
                    type: 'string',
                    enum: ['7d', '30d', '90d'],
                    description: 'Rolling window size (default 30d).',
                },
                features: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional feature names to scope costs to.',
                },
            },
        },
    },
    {
        name: 'margint_get_customer',
        description:
            'Get detailed cost, revenue, margin, and recent events for a single customer ' +
            "by your external ID (the one you pass to the SDK as customerId). Includes " +
            'per-feature cost breakdown and up to 50 recent cost events.',
        inputSchema: {
            type: 'object',
            properties: {
                externalId: {
                    type: 'string',
                    description: "The customer's ID as you pass it to the SDK.",
                },
                range: {
                    type: 'string',
                    enum: ['7d', '30d', '90d'],
                    description: 'Rolling window size (default 30d).',
                },
            },
            required: ['externalId'],
        },
    },
    {
        name: 'margint_cost_overview',
        description:
            'Aggregate cost, revenue, and margin across the whole workspace over a rolling ' +
            'window. Returns totals, per-day sparks, and the count of unprofitable customers. ' +
            'Use this for "how are we doing this week?" questions.',
        inputSchema: {
            type: 'object',
            properties: {
                range: {
                    type: 'string',
                    enum: ['7d', '30d', '90d'],
                    description: 'Rolling window size (default 30d).',
                },
            },
        },
    },
    {
        name: 'margint_check_budget',
        description:
            'Check whether a customer is still within their configured monthly budgets. ' +
            'Agents can call this before making an LLM call to self-gate. Returns ' +
            '{ allowed: true | false } with any warnings or breaches. Cached 60s server-side.',
        inputSchema: {
            type: 'object',
            properties: {
                customer: {
                    type: 'string',
                    description: "The customer's external ID.",
                },
                feature: {
                    type: 'string',
                    description: 'Optional feature for feature-scoped budgets.',
                },
            },
            required: ['customer'],
        },
    },
] as const

type ToolResponse = {
    content: { type: 'text'; text: string }[]
    isError?: boolean
}

function textBlock(payload: unknown): ToolResponse {
    return { content: [{ type: 'text', text: JSON.stringify(payload) }] }
}

export async function callTool(
    name: string,
    args: unknown,
    client: MargintClient,
): Promise<ToolResponse> {
    switch (name) {
        case 'margint_list_customers': {
            const input = listCustomersInput.parse(args ?? {})
            const query: Record<string, string | undefined> = { range: input.range }
            if (input.features && input.features.length > 0) {
                query.features = input.features.join(',')
            }
            const res = await client.get<{ data: CustomerRow[] }>('/api/v1/customers', query)
            const all = res.data
            const sorted = [...all].sort((a, b) => a.marginPercent - b.marginPercent)
            const shown = sorted.slice(0, MAX_ROWS)
            const summary =
                `${shown.length} of ${all.length} customers, sorted by margin ascending ` +
                `(${input.range ?? '30d'} window). ` +
                `${all.filter((c) => c.marginPercent < 0).length} unprofitable.`
            return textBlock({
                summary,
                rows: shown,
                hasMore: all.length > shown.length,
                total: all.length,
            })
        }
        case 'margint_get_customer': {
            const input = getCustomerInput.parse(args)
            const path = `/api/v1/customers/${encodeURIComponent(input.externalId)}`
            const res = await client.get<{ data: CustomerDetail }>(path, { range: input.range })
            const d = res.data
            const summary =
                `${d.externalId} — cost $${(d.stats.cost.current / 100).toFixed(2)}, ` +
                `revenue $${(d.stats.revenue.current / 100).toFixed(2)}, ` +
                `margin ${d.stats.margin.current}% (${d.marginState}) over ${d.days}d.`
            return textBlock({ summary, data: d })
        }
        case 'margint_cost_overview': {
            const input = overviewInput.parse(args ?? {})
            const res = await client.get<{ data: CostsOverview }>('/api/v1/costs/overview', {
                range: input.range,
            })
            const d = res.data
            const summary =
                `Over ${d.days}d: cost $${(d.stats.cost.current / 100).toFixed(2)}, ` +
                `revenue $${(d.stats.revenue.current / 100).toFixed(2)}, ` +
                `margin ${d.stats.margin.current}%, ${d.stats.red.current} of ${d.customerCount} ` +
                `customers unprofitable.`
            return textBlock({ summary, data: d })
        }
        case 'margint_check_budget': {
            const input = checkBudgetInput.parse(args)
            const res = await client.get<BudgetCheck>('/api/v1/budgets/check', {
                customer: input.customer,
                feature: input.feature,
            })
            const summary = res.allowed
                ? `Allowed${'warnings' in res && res.warnings?.length ? ` (${res.warnings.length} warning)` : ''}.`
                : `Blocked: ${res.reason} (${res.breaches.length} breach).`
            return textBlock({ summary, data: res })
        }
        default:
            return {
                content: [{ type: 'text', text: `Unknown tool: ${name}` }],
                isError: true,
            }
    }
}

type CustomerRow = {
    id: string
    externalId: string
    name: string | null
    email: string | null
    mrrCents: number
    costCents: number
    marginCents: number
    marginPercent: number
    marginState: string
    spark: number[]
}

type CustomerDetail = {
    externalId: string
    days: number
    marginState: string
    stats: {
        cost: { current: number }
        revenue: { current: number }
        margin: { current: number }
    }
}

type CostsOverview = {
    days: number
    customerCount: number
    stats: {
        cost: { current: number }
        revenue: { current: number }
        margin: { current: number }
        red: { current: number }
    }
}

type BudgetCheck =
    | { allowed: true; warnings?: unknown[] }
    | { allowed: false; reason: string; breaches: unknown[] }
