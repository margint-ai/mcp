const DEFAULT_BASE_URL = 'https://app.margint.dev'

export class MargintApiError extends Error {
    constructor(
        public readonly status: number,
        public readonly code: string,
        message: string,
    ) {
        super(message)
        this.name = 'MargintApiError'
    }
}

export class MargintClient {
    private apiKey: string
    private baseUrl: string

    constructor(opts: { apiKey: string; baseUrl?: string }) {
        this.apiKey = opts.apiKey
        this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    }

    async get<T>(path: string, query?: Record<string, string | undefined>): Promise<T> {
        const url = new URL(this.baseUrl + path)
        if (query) {
            for (const [k, v] of Object.entries(query)) {
                if (v !== undefined) url.searchParams.set(k, v)
            }
        }
        const res = await fetch(url, {
            headers: {
                Authorization: `Bearer ${this.apiKey}`,
                Accept: 'application/json',
            },
        })

        if (!res.ok) {
            let code = 'HTTP_ERROR'
            let message = `${res.status} ${res.statusText}`
            try {
                const body = (await res.json()) as { error?: { message?: string; code?: string } }
                if (body.error?.message) message = body.error.message
                if (body.error?.code) code = body.error.code
            } catch {
                /* empty body or non-JSON; keep defaults */
            }
            throw new MargintApiError(res.status, code, message)
        }

        return (await res.json()) as T
    }
}
