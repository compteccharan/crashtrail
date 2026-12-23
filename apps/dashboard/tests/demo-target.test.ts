import { expect, test, vi } from "vitest";
import { callDemoTarget } from "../convex/lib/demoTarget";

const respond = (status: number) => vi.fn<typeof fetch>(async () => new Response("{}", { status }));

test("a 500 is a live crash, and the run id is sent", async () => {
  const fetchFn = respond(500);
  expect(await callDemoTarget("https://demo.test", "vip-coupon", "run-1", fetchFn)).toEqual({
    mode: "live",
    httpStatus: 500,
  });
  const [url, init] = fetchFn.mock.calls[0]!;
  expect(String(url)).toBe("https://demo.test/checkout/apply-coupon");
  expect(JSON.parse(String(init?.body))).toMatchObject({ runId: "run-1", coupon: { code: "VIP20" } });
});

test("keeps a base path and ignores trailing slashes", async () => {
  const fetchFn = respond(500);
  await callDemoTarget(" https://demo.test/api/ ", "guest-invoice", "run-1", fetchFn);
  expect(String(fetchFn.mock.calls[0]![0])).toBe("https://demo.test/api/invoices/format-customer");
});

test.each([undefined, "", "  "])("simulates without a request when the URL is %j", async (url) => {
  const fetchFn = respond(500);
  expect(await callDemoTarget(url, "vip-coupon", "run-1", fetchFn)).toEqual({
    mode: "simulated",
    fallbackReason: "not_configured",
  });
  expect(fetchFn).not.toHaveBeenCalled();
});

test.each(["not a url", "ftp://demo.test"])("simulates when the URL is invalid: %s", async (url) => {
  expect(await callDemoTarget(url, "vip-coupon", "run-1", respond(500))).toEqual({
    mode: "simulated",
    fallbackReason: "invalid_url",
  });
});

test("simulates when the target is unreachable", async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => {
    throw new TypeError("fetch failed");
  });
  expect(await callDemoTarget("https://demo.test", "vip-coupon", "run-1", fetchFn)).toEqual({
    mode: "simulated",
    fallbackReason: "unreachable",
  });
});

test.each([200, 404, 502])("simulates but records the status when the target answers %i", async (status) => {
  expect(await callDemoTarget("https://demo.test", "vip-coupon", "run-1", respond(status))).toEqual({
    mode: "simulated",
    fallbackReason: "unexpected_status",
    httpStatus: status,
  });
});
