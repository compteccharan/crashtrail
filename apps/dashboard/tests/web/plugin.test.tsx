import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import {
  DEFAULT_PORT,
  ENDPOINTS,
  ENV_GROUPS,
  INSTALL_COMMANDS,
  KEY_COMMANDS,
  PERMISSIONS,
  RUN_COMMANDS,
} from "../../src/data/plugin";
import { PluginPage } from "../../src/pages/PluginPage";

// npm runs the tests from apps/dashboard.
const PLUGIN = resolve(process.cwd(), "../../packages/plugin-core");
const read = (path: string) => readFileSync(join(PLUGIN, path), "utf8");

test("the commands, endpoints, port and permissions match the plugin's README", () => {
  const readme = read("README.md");
  for (const commands of [INSTALL_COMMANDS, KEY_COMMANDS, RUN_COMMANDS]) {
    expect(readme).toContain(commands);
  }
  const endpoints = [...readme.matchAll(/^- `((?:GET|POST) \/\S*)`/gm)].map((match) => match[1]);
  expect(ENDPOINTS.map(({ method, path }) => `${method} ${path}`)).toEqual(endpoints);
  const permissions = [...readme.matchAll(/^- `(\w+:(?:read|write))`/gm)].map((match) => match[1]);
  expect(PERMISSIONS.map(({ name }) => name)).toEqual(permissions);
  expect(readme).toContain(`default \`${DEFAULT_PORT}\``);
});

test("the environment variables match the plugin's .env.example", () => {
  const names = [...read(".env.example").matchAll(/^([A-Z_]+)=/gm)].map((match) => match[1]!);
  expect(ENV_GROUPS.flatMap(({ vars }) => vars.map(({ name }) => name as string)).sort()).toEqual(names.sort());
});

test("the independence claims on the page are true", () => {
  expect(JSON.parse(read("package.json"))).not.toHaveProperty("dependencies");
  const files = readdirSync(join(PLUGIN, "src"), { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith(".ts"),
  );
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    expect(read(join("src", file)), file).not.toMatch(/dashboard|convex/i);
  }
});

test("the page shows every endpoint", () => {
  render(<PluginPage />);
  for (const { method, path } of ENDPOINTS) {
    expect(screen.getByRole("heading", { name: `${method} ${path}` })).toBeInTheDocument();
  }
});
