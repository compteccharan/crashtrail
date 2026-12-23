import type { ReactNode } from "react";
import { Badge, CodeBlock, PageHeader } from "../components/ui";
import {
  DEFAULT_PORT,
  ENDPOINTS,
  ENV_GROUPS,
  INSTALL_COMMANDS,
  KEY_COMMANDS,
  PERMISSIONS,
  RUN_COMMANDS,
} from "../data/plugin";

const PROOF = [
  { fact: "0 runtime dependencies", detail: "Its package.json has dev dependencies only: TypeScript, Vitest and Node types." },
  { fact: "0 dashboard imports", detail: "No file in the package's source mentions the dashboard or Convex." },
  { fact: "Its own server", detail: `npm start listens on port ${DEFAULT_PORT}. This dashboard never calls it.` },
];

export function PluginPage() {
  return (
    <>
      <PageHeader title="Standalone plugin">
        <code className="font-mono text-sm text-fg">packages/plugin-core</code> is the Entire and Sentry plugin. It
        installs, runs and passes its tests without this dashboard. You could delete{" "}
        <code className="font-mono text-sm text-fg">apps/dashboard</code> and it would still work.
      </PageHeader>

      <dl className="mb-12 grid divide-y divide-line rounded-lg border border-line bg-surface md:grid-cols-3 md:divide-x md:divide-y-0">
        {PROOF.map(({ fact, detail }) => (
          <div key={fact} className="p-4 sm:p-5">
            <dt className="font-medium">{fact}</dt>
            <dd className="mt-1 text-[13px] leading-5 text-muted">{detail}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-12">
        <Section title="Install" intro="Needs Node 20.12 or later.">
          <CodeBlock code={INSTALL_COMMANDS} label="install commands" />
          <p className="leading-6 text-muted">
            Generate a plugin key, then register the public key in Entire under Settings, Plugins.
          </p>
          <CodeBlock code={KEY_COMMANDS} label="key commands" />
        </Section>

        <Section
          title="Environment"
          intro={
            <>
              Copy <Code>.env.example</Code> to <Code>.env</Code>. The full pipeline needs the private key, installation ID,
              repo path and repo ID. Sentry webhooks also need the client secret.
            </>
          }
        >
          <div className="divide-y divide-line rounded-lg border border-line bg-surface">
            {ENV_GROUPS.map(({ title, vars }) => (
              <div key={title} className="p-4">
                <h3 className="mb-3 text-[13px] font-medium text-muted">{title}</h3>
                <dl className="space-y-2.5">
                  {vars.map(({ name, note }) => (
                    <div key={name} className="gap-4 sm:grid sm:grid-cols-[17rem_minmax(0,1fr)]">
                      <dt className="font-mono text-[13px] wrap-anywhere">{name}</dt>
                      <dd className="text-[13px] leading-5 wrap-anywhere text-muted">{note}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Run" intro="Typecheck, test, build and start the server.">
          <CodeBlock code={RUN_COMMANDS} label="run commands" />
          <CodeBlock code={`curl http://localhost:${DEFAULT_PORT}/health`} label="health check command" />
        </Section>

        <Section title="Endpoints" intro="Slow work runs after the response, because Entire expects a 2xx within 10 seconds.">
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {ENDPOINTS.map(({ method, path, purpose, auth, response }) => (
              <li key={path} className="p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <h3 className="font-mono text-[13px] font-medium">
                    {method} {path}
                  </h3>
                  <Badge>{auth === "None" ? "No auth" : auth}</Badge>
                </div>
                <p className="mt-2 leading-6 text-muted">{purpose}</p>
                <p className="mt-1 font-mono text-xs leading-5 wrap-anywhere text-faint">{response}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Permissions" intro="Register these in Entire. Subscribe to ref, trail_change and trail_change_gates.">
          <dl className="space-y-2.5 rounded-lg border border-line bg-surface p-4">
            {PERMISSIONS.map(({ name, note }) => (
              <div key={name} className="gap-4 sm:grid sm:grid-cols-[10rem_minmax(0,1fr)]">
                <dt className="font-mono text-[13px]">{name}</dt>
                <dd className="text-[13px] leading-5 text-muted">{note}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
    </>
  );
}

function Section({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-12">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 text-[13px] leading-5 text-muted">{intro}</p>
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-fg">{children}</code>;
}
