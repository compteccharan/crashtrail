export const FAKE_API_URL = "https://app.daytona.io/api";
export const FAKE_TOOLBOX_URL = "https://proxy.daytona.test/toolbox";

export type FakeExec = { command: string; cwd?: string; timeout?: number };
export type FakeCall = { method: string; url: string; authorization: string | null; body?: unknown };

type FakeDaytonaOptions = {
  create?: () => Response;
  get?: () => Response;
  remove?: () => Response;
  exec?: (exec: FakeExec) => Response;
};

/** In-memory Daytona that only answers the routes the playground runner uses. */
export function fakeDaytona(options: FakeDaytonaOptions = {}) {
  const calls: FakeCall[] = [];
  const execs: FakeExec[] = [];
  const fetchMock: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, authorization: new Headers(init?.headers).get("authorization"), body });

    switch (`${method} ${url}`) {
      case `POST ${FAKE_API_URL}/sandbox`:
        return options.create?.() ?? sandboxResponse();
      case `GET ${FAKE_API_URL}/sandbox/sbx_1`:
        return options.get?.() ?? sandboxResponse();
      case `GET ${FAKE_API_URL}/sandbox/sbx_1/toolbox-proxy-url`:
        return Response.json({ url: FAKE_TOOLBOX_URL });
      case `DELETE ${FAKE_API_URL}/sandbox/sbx_1`:
        return options.remove?.() ?? sandboxResponse({ state: "destroying" });
      case `POST ${FAKE_TOOLBOX_URL}/sbx_1/process/execute`: {
        const exec = body as FakeExec;
        execs.push(exec);
        return options.exec?.(exec) ?? execResponse(0);
      }
      default:
        if (method === "DELETE" && url.startsWith(`${FAKE_API_URL}/sandbox/`)) {
          return options.remove?.() ?? sandboxResponse({ state: "destroying" });
        }
        return Response.json({ message: `no route for ${method} ${url}` }, { status: 404 });
    }
  };
  const count = (method: string, path: string) =>
    calls.filter((call) => call.method === method && call.url === `${FAKE_API_URL}${path}`).length;
  return {
    fetch: fetchMock,
    calls,
    execs,
    deletes: () => calls.filter((call) => call.method === "DELETE" && call.url.startsWith(`${FAKE_API_URL}/sandbox/`)).length,
    sandboxDeletes: () => count("DELETE", "/sandbox/sbx_1"),
  };
}

export function sandboxResponse(overrides: Record<string, unknown> = {}): Response {
  return Response.json({ id: "sbx_1", state: "started", toolboxProxyUrl: FAKE_TOOLBOX_URL, ...overrides });
}

export function execResponse(exitCode: number, result = ""): Response {
  return Response.json({ exitCode, result });
}

export const CRASH_OUTPUT = [
  "POST http://localhost:4000/checkout/apply-coupon",
  '500 {"error":"Internal server error"}',
  'Crashed as expected. Sentry fingerprint: ["demo", "sandbox"]',
].join("\n");
