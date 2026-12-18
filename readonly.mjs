import fs from "node:fs";
// Only indexed strings are accessible. No paths from the model reach filesystem APIs.
export default function (pi) {
  const files = new Map(
    Object.entries(
      JSON.parse(fs.readFileSync(process.env.CR_SNAPSHOT, "utf8")),
    ),
  );
  const result = (text) => ({
    content: [{ type: "text", text: text.slice(0, 9000) || "No matches" }],
    details: {},
  });
  pi.registerTool({
    name: "repo_read",
    label: "Read file",
    description: "Read repository file by relative path. Optional start line.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, line: { type: "integer" } },
      required: ["path"],
    },
    async execute(_, a) {
      const start = Math.max(0, (a.line || 1) - 1);
      return result(
        (files.get(a.path) || "")
          .split("\n")
          .slice(start, start + 150)
          .map((l, i) => i + start + 1 + " " + l)
          .join("\n"),
      );
    },
  });
  pi.registerTool({
    name: "repo_search",
    label: "Search",
    description:
      "Literal substring search in file names and code. Empty string lists paths.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
    async execute(_, a) {
      const lines = [];
      for (const [path, text] of files) {
        if (path.includes(a.query)) lines.push(path);
        if (a.query && text.includes(a.query)) {
          const i = text.indexOf(a.query);
          lines.push(
            path +
              ":" +
              text.slice(0, i).split("\n").length +
              " " +
              text.slice(Math.max(0, i - 40), i + 90),
          );
        }
        if (lines.length >= 60) break;
      }
      return result(lines.join("\n"));
    },
  });
  const budget = Number(process.env.CR_TOKENS || 0),
    maxTurns = Number(process.env.CR_MAX_TURNS || 0);
  let left = budget,
    turns = 0;
  pi.on("turn_end", async (e, ctx) => {
    const u = e.message.usage || {};
    left -= u.totalTokens || (u.input || 0) + (u.output || 0);
    turns++;
    if (maxTurns > 0 && turns >= maxTurns) {
      fs.writeFileSync(process.env.CR_LIMIT, `已达到最大轮次 ${maxTurns}`);
      ctx.abort();
    } else if (budget > 0 && left <= 0) {
      fs.writeFileSync(
        process.env.CR_LIMIT,
        `已达到 Token 预算 ${budget}`,
      );
      ctx.abort();
    }
  });
}
