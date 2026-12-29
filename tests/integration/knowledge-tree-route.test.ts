import { GET } from "@/app/api/knowledge-tree/route";

function get(params: Record<string, string> = {}) {
  return GET(new Request(`http://localhost/api/knowledge-tree?${new URLSearchParams(params)}`));
}

describe("Knowledge Tree HTTP route", () => {
  it("returns the full constellation and rejects conflicting map queries", async () => {
    const response = await get({ map: "1" });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.nodes).toHaveLength(363);
    expect(data.roots).toHaveLength(14);
    expect(data.bridges.length).toBeGreaterThan(363);
    expect(data.nodes[0]).toMatchObject({ x: expect.any(Number), y: expect.any(Number), color: expect.any(String) });
    expect((await get({ map: "0" })).status).toBe(400);
    expect((await get({ map: "1", node: "r01" })).status).toBe(400);
    expect((await get({ map: "1", q: "faith" })).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/knowledge-tree?map=1&map=1"))).status).toBe(400);
  });
  it("lists roots with source attribution and the exploratory disclaimer", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.meta).toMatchObject({ verseCount: 31_098, counts: { roots: 14, mids: 70, leaves: 279 }, source: { translation: "web", attribution: "eBible.org" } });
    expect(payload.meta.disclaimer).toContain("not a doctrinal hierarchy or theological authority");
    expect(payload.roots).toHaveLength(14);
    expect(JSON.stringify(payload)).not.toContain("verse_indices");
  });

  it("returns node exemplars, ancestor breadcrumbs, children, and resolved bridges", async () => {
    const response = await get({ node: "r11-m02" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.node.id).toBe("r11-m02");
    expect(payload.node.exemplars).toHaveLength(5);
    expect(payload.ancestors).toMatchObject([{ id: "r11" }]);
    expect(payload.children.length).toBeGreaterThan(0);
    expect(payload.relatedNodes[0]).toMatchObject({ id: expect.any(String), label: expect.any(String), score: expect.any(Number) });
    expect((await get({ node: "r11-m02-l02" })).status).toBe(200);
  });

  it.each(["bad", "r1", "r01-m1", "r01-m01-l01-extra", "../r01", "__proto__", ""]) ("rejects invalid node ID %j with 400", async (node) => {
    expect((await get({ node })).status).toBe(400);
  });

  it("returns 404 for well-formed IDs absent from the tree", async () => {
    expect((await get({ node: "r99" })).status).toBe(404);
    expect((await get({ node: "r01-m99-l99" })).status).toBe(404);
  });

  it("returns ranked neighborhood matches with reasons and keeps search responses private", async () => {
    const response = await get({ q: "faith truth conscience" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const payload = await response.json();
    expect(payload.query).toBe("faith truth conscience");
    expect(payload.matches[0]).toMatchObject({ id: "r09-m05-l01", score: expect.any(Number), matchReasons: expect.any(Array) });
    expect((await (await get({ q: "zzzxqv" })).json()).matches).toEqual([]);
  });

  it.each(["", " ", "x".repeat(161)])("rejects empty or oversized search %j", async (q) => {
    expect((await get({ q })).status).toBe(400);
  });

  it("rejects ambiguous query combinations and duplicate query parameters", async () => {
    expect((await get({ node: "r01", q: "faith" })).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/knowledge-tree?q=faith&q=prayer"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/knowledge-tree?node=r01&node=r02"))).status).toBe(400);
  });
});
