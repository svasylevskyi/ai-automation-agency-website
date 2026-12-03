// Preloaded only by the HTTP integration job to keep synthetic events on the runner.
import { appendFile } from "node:fs/promises";
if (!process.env.GA4_TEST_CAPTURE || process.env.GA4_MEASUREMENT_ID !== "G-TEST123456") {
  throw new Error("The GA4 test capture requires the isolated test stream.");
}
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "region1.google-analytics.com") return originalFetch(input, init);
  const request = new Request(input, init);
  if (url.pathname !== "/mp/collect" || url.searchParams.get("measurement_id") !== "G-TEST123456") {
    throw new Error("Unexpected analytics test destination");
  }
  await appendFile(process.env.GA4_TEST_CAPTURE, (await request.text()) + "\n");
  return new Response(null, { status: 204 });
};
