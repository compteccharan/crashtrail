// Sends the guest checkout that crashes POST /invoices/format-customer. The server must be running.
import { loadEnvFile } from "node:process";

try {
  loadEnvFile(); // Use the same PORT as the server.
} catch (error) {
  if (error.code !== "ENOENT") {
    throw error;
  }
}

const url = `http://localhost:${Number(process.env.PORT) || 4000}/invoices/format-customer`;
const runId = process.argv[2] ?? `invoice-${Date.now()}`;
const payload = {
  invoice: { id: "inv_1042", amount: 12999, currency: "USD", issuedAt: "2026-12-23T03:30:00Z" },
  customer: { name: "Guest Shopper", email: "guest@example.com" },
  runId,
};

console.log(`POST ${url}\n${JSON.stringify(payload)}`);
try {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  console.log(`${response.status} ${await response.text()}`);
  if (response.status === 500) {
    console.log(`Crashed as expected. Sentry fingerprint: ["demo", "${runId}"]`);
  } else {
    console.error("Expected a 500. Is the server running the latest build?");
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Request failed: ${error.cause?.code ?? error.message}. Start the server with npm start.`);
  process.exitCode = 1;
}
