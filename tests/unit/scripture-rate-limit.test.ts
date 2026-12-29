import { __testables } from "@/lib/scripture-rate-limit";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Scripture rate limits", () => {
  it("uses safe defaults and clamps extreme limits", () => {
    expect(__testables.readPositiveInteger(undefined, 8, 100)).toBe(8);
    expect(__testables.readPositiveInteger("invalid", 8, 100)).toBe(8);
    expect(__testables.readPositiveInteger("0", 8, 100)).toBe(8);
    expect(__testables.readPositiveInteger("500", 8, 100)).toBe(100);
  });

  it("bounds public DBS chapter reads by pseudonymous actor", () => {
    vi.stubEnv("RATE_LIMIT_SECRET", "rate-limit-test-secret");
    vi.stubEnv("DBS_READS_PER_10_MINUTES", "75");
    vi.stubEnv("DBS_GLOBAL_READS_PER_10_MINUTES", "2500");

    const rules = __testables.getDbsReadRules({
      headers: { "x-forwarded-for": "203.0.113.25" }
    });

    expect(rules).toHaveLength(2);
    expect(rules[0]).toEqual(
      expect.objectContaining({ limit: 75, scope: "actor" })
    );
    expect(rules[0].key).toMatch(/^dbs_read:actor:[a-f0-9]{32}$/);
    expect(rules[1]).toEqual(
      expect.objectContaining({
        key: "dbs_read:global",
        limit: 2500,
        scope: "global"
      })
    );
  });

  it("keeps ESV API use inside conservative shared limits", () => {
    const defaults = __testables.getEsvApiRules();
    expect(defaults.map((rule) => rule.limit)).toEqual([30, 500, 2500]);
    expect(defaults.every((rule) => rule.scope === "global")).toBe(true);

    vi.stubEnv("ESV_REQUESTS_PER_MINUTE", "1000");
    vi.stubEnv("ESV_REQUESTS_PER_HOUR", "2000");
    vi.stubEnv("ESV_REQUESTS_PER_DAY", "10000");
    const clamped = __testables.getEsvApiRules();
    expect(clamped.map((rule) => rule.limit)).toEqual([30, 500, 2500]);
  });
});
