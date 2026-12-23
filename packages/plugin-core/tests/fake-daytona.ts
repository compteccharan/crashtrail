export const FAKE_API_URL = "https://daytona.test/api";
export const FAKE_TOOLBOX_URL = "https://proxy.daytona.test/toolbox";

export type FakeExec = { command: string; cwd?: string; envs?: Record<string, string>; timeout?: number };
export type FakeCall = { method: string; url: string; authorization: string | null; body?: unknown };

type FakeDaytonaOptions = {
  /** Response to `POST /sandbox`. */
  create?: () => Response;
  /** Response to `GET /sandbox/{id}`. */
  get?: () => Response;
  /** Response to `DELETE /sandbox/{id}`. */
  remove?: () => Response;
  /** Response to a toolbox command. Defaults to exit code 0 with no output. */
  exec?: (exec: FakeExec) => Response;
};

/** In-memory Daytona that only answers the routes in Daytona's published OpenAPI specs; anything else is a 404. */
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
        return Response.json({ message: `no route for ${method} ${url}` }, { status: 404 });
    }
  };
  const count = (method: string, path: string) =>
    calls.filter((call) => call.method === method && call.url === `${FAKE_API_URL}${path}`).length;
  return {
    fetch: fetchMock,
    calls,
    execs,
    polls: () => count("GET", "/sandbox/sbx_1"),
    deletes: () => count("DELETE", "/sandbox/sbx_1"),
  };
}

export function sandboxResponse(overrides: Record<string, unknown> = {}): Response {
  return Response.json({ id: "sbx_1", state: "started", toolboxProxyUrl: FAKE_TOOLBOX_URL, ...overrides });
}

export function execResponse(exitCode: number, result = ""): Response {
  return Response.json({ exitCode, result });
}

/** The form in which the runner sends a command without single quotes to the toolbox. */
export function wrapped(command: string): string {
  return `/bin/sh -c '${command}' 2>&1`;
}
