import { createJsonStringFieldExtractor, createSseEventParser } from "@/lib/ai-json-stream";

describe("incremental JSON string field extraction", () => {
  it.each([1, 2, 5, 13, 1000])("decodes only the root field in %i-character chunks", (size) => {
    const source = ' \r\n```json\n{"context":[{"answer":"nested"},["answer"]],'
      + '"before":"escaped quote: \\" and a }", "\\u0061nswer": "Say \\"hi\\"\\nSlash \\/ \\\\ \\b\\f\\r\\t \\u2764 \\uD83D\\uDE4F",'
      + '"recommendations":[{"reference":"John 3:16"}]}\n```';
    const expected = 'Say "hi"\nSlash / \\ \b\f\r\t ❤ 🙏';
    const extractor = createJsonStringFieldExtractor("answer");
    let result = "";
    for (let index = 0; index < source.length; index += size) {
      result += extractor.push(source.slice(index, index + size));
      expect(expected.startsWith(result)).toBe(true);
    }
    expect(result).toBe(expected);
  });

  it("emits plain text as it arrives and holds incomplete escapes and surrogate pairs", () => {
    const extractor = createJsonStringFieldExtractor("answer");
    expect(extractor.push('{"answer":"Pray \\uD')).toBe("Pray ");
    expect(extractor.push("83D\\uDE")).toBe("");
    expect(extractor.push("4F \\u00")).toBe("🙏 ");
    expect(extractor.push('e9","recommendations":')).toBe("é");
    expect(extractor.push('[{"answer":"ignore this"}]}')).toBe("");
  });

  it("keeps literal surrogate pairs intact across chunk boundaries", () => {
    const extractor = createJsonStringFieldExtractor("answer");
    expect(extractor.push('{"answer":"\uD83D')).toBe("");
    expect(extractor.push('\uDE4F"}')).toBe("🙏");
  });

  it.each([
    '{"context":{"answer":"nested"}}',
    '[{"answer":"nested"}]',
    '{"answer":[{"answer":"nested"}]}',
    '{"answer":true,"other":"ignore this"}',
    '{"answer":"","recommendations":["John 3:16"]}'
  ])("emits nothing for missing or empty string values: %s", (input) => {
    expect(createJsonStringFieldExtractor("answer").push(input)).toBe("");
  });

  it("accepts a different top-level key and ignores preceding scalar values", () => {
    const extractor = createJsonStringFieldExtractor("context");
    expect(extractor.push('{"answer":42,"passage":null,"context":"Study the passage."}')).toBe("Study the passage.");
  });
});

describe("incremental SSE parsing", () => {
  it.each([1, 2, 4, 15, 1000])("parses mixed line endings and multiple data lines in %i-character chunks", (size) => {
    const events = vi.fn();
    const parser = createSseEventParser(events);
    const source = ': heartbeat\r\nevent: meta\r\ndata: {"passages":\r\ndata:  []}\r\n\r\n'
      + 'data: default event\n\nevent: delta\rdata: one: two\r\r'
      + 'event: ignored\n\ndata\n\nevent: incomplete\ndata: some';
    for (let index = 0; index < source.length; index += size) {
      parser.push(source.slice(index, index + size));
    }
    expect(events.mock.calls.map(([event]) => event)).toEqual([
      { event: "meta", data: '{"passages":\n []}' },
      { event: "message", data: "default event" },
      { event: "delta", data: "one: two" },
      { event: "message", data: "" }
    ]);
    parser.push("\n\n");
    expect(events).toHaveBeenLastCalledWith({ event: "incomplete", data: "some" });
  });
});
