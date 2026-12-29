import { databaseRequest } from "@/lib/db-request";
import { captureServerException } from "@/lib/sentry";

afterEach(() => vi.unstubAllEnvs());

it("does nothing without a server DSN", () => {
  vi.stubEnv("SENTRY_DSN", undefined);
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  captureServerException(new Error("ignored"));
  expect(fetch).not.toHaveBeenCalled();
});

it("sends an envelope through waitUntil and contains reporting failures", async () => {
  vi.stubEnv("SENTRY_DSN", "https://public@sentry.test/prefix/42");
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
  databaseRequest.run({ prisma: null, waitUntil }, () => {
    captureServerException(new TypeError("test error"), { route: "/api/study", status: 500 });
  });
  await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();

  const [input, init] = fetch.mock.calls[0];
  expect(String(input)).toBe("https://sentry.test/prefix/api/42/envelope/?sentry_key=public&sentry_version=7");
  const [header, item, event] = String(init?.body).split("\n").map((line) => JSON.parse(line));
  expect(header.event_id).toMatch(/^[a-f0-9]{32}$/);
  expect(item.type).toBe("event");
  expect(event).toMatchObject({
    event_id: header.event_id,
    tags: { route: "/api/study", status: "500" },
    exception: { values: [{ type: "TypeError", value: "test error" }] }
  });
});
