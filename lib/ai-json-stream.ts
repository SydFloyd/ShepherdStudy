const stringEscapes: Record<string, string> = {
  '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t"
};

export function createJsonStringFieldExtractor(targetKey: string) {
  let depth = 0;
  let position: "key" | "colon" | "value" | "after" = "key";
  let string: "key" | "target" | "ignored" | null = null;
  let key = "";
  let escaped = false;
  let unicode: string | null = null;
  let highSurrogate = "";
  let finished = false;

  return {
    push(chunk: string): string {
      let output = "";

      for (const char of chunk) {
        if (finished) break;
        if (depth === 0) {
          // Skip the preamble, including an optional Markdown code fence.
          if (char === "{") depth = 1;
          else if (char === "[") finished = true;
          continue;
        }

        if (string) {
          let decoded = char;
          if (unicode !== null) {
            if (!/^[0-9a-f]$/i.test(char)) {
              finished = true;
              break;
            }
            unicode += char;
            if (unicode.length < 4) continue;
            decoded = String.fromCharCode(parseInt(unicode, 16));
            unicode = null;
          } else if (escaped) {
            escaped = false;
            if (char === "u") {
              unicode = "";
              continue;
            }
            if (!Object.hasOwn(stringEscapes, char)) {
              finished = true;
              break;
            }
            decoded = stringEscapes[char];
          } else if (char === "\\") {
            escaped = true;
            continue;
          } else if (char === '"') {
            if (string === "target") {
              output += highSurrogate;
              finished = true;
            }
            if (string === "key") position = "colon";
            string = null;
            continue;
          }

          if (string === "key") key += decoded;
          if (string === "target") {
            // Hold a high surrogate until the next character so a pair is
            // delivered together even when separate chunks contain its halves.
            output += highSurrogate;
            highSurrogate = "";
            const code = decoded.charCodeAt(0);
            if (decoded.length === 1 && code >= 0xd800 && code <= 0xdbff) {
              highSurrogate = decoded;
            } else {
              output += decoded;
            }
          }
          continue;
        }

        if (char === '"') {
          if (depth === 1 && position === "key") {
            string = "key";
            key = "";
          } else {
            string = depth === 1 && position === "value" && key === targetKey
              ? "target"
              : "ignored";
            if (depth === 1) position = "after";
          }
        } else if (char === "{" || char === "[") {
          if (depth === 1) position = "after";
          depth += 1;
        } else if (char === "}" || char === "]") {
          depth -= 1;
          if (depth === 0) finished = true;
        } else if (depth === 1) {
          if (char === ",") position = "key";
          else if (char === ":" && position === "colon") position = "value";
          else if (!/\s/.test(char)) position = "after";
        }
      }

      return output;
    }
  };
}

export function createSseEventParser(onEvent: (event: { event: string; data: string }) => void) {
  let line = "";
  let event = "";
  let data: string[] = [];
  let skipLineFeed = false;

  function parseLine() {
    if (line === "") {
      const message = data.length > 0 ? { event: event || "message", data: data.join("\n") } : null;
      event = "";
      data = [];
      if (message) onEvent(message);
      return;
    }

    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
    if (field === "event") event = value;
    if (field === "data") data.push(value);
  }

  return {
    push(chunk: string): void {
      for (const char of chunk) {
        if (skipLineFeed) {
          skipLineFeed = false;
          if (char === "\n") continue;
        }
        if (char === "\r" || char === "\n") {
          parseLine();
          line = "";
          skipLineFeed = char === "\r";
        } else {
          line += char;
        }
      }
    }
  };
}
