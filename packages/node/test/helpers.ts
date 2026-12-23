import type { FetchLike } from "../src/http.js";

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export type Handler = (call: RecordedCall) => { status: number; body?: unknown; headers?: Record<string, string> } | Error;

/** A fake fetch that answers from a list of [method path-regex, handler] routes and records every call. */
export function mockFetch(routes: Array<[string, Handler]>): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const call: RecordedCall = {
      url: input,
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const path = new URL(input).pathname;
    for (const [key, handler] of routes) {
      const [method, pattern] = key.split(" ") as [string, string];
      if (method === call.method && new RegExp(`^${pattern}$`).test(path)) {
        const result = handler(call);
        if (result instanceof Error) throw result;
        const text = result.body === undefined ? "" : typeof result.body === "string" ? result.body : JSON.stringify(result.body);
        return new Response(text.length ? text : null, { status: result.status, headers: result.headers });
      }
    }
    return new Response(JSON.stringify({ message: `no route for ${call.method} ${path}` }), { status: 599 });
  };
  return { fetch, calls };
}

export const noSleep = async () => {};
