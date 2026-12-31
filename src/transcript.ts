import * as fs from "fs";
import * as path from "path";

// Transcripts reach a gigabyte, so nothing here ever reads one from the start.
const CHUNK = 8 << 20;

export async function tail(file: string, bytes: number): Promise<string> {
  const h = await fs.promises.open(file, "r");
  try {
    const { size } = await h.stat();
    const n = Math.min(size, bytes);
    const buf = Buffer.alloc(n);
    const { bytesRead } = await h.read(buf, 0, n, size - n);
    return buf.toString("utf8", 0, bytesRead);
  } finally {
    await h.close();
  }
}

export interface JobInfo {
  title: string;
  command: string;
}

/** Finds the call that started a background job, reading backwards and stopping at the time the job began. */
export async function findJob(file: string, taskId: string, born: number): Promise<JobInfo | undefined> {
  const h = await fs.promises.open(file, "r");
  try {
    let end = (await h.stat()).size;
    let carry = Buffer.alloc(0);
    let toolId: string | undefined;
    while (end > 0) {
      const start = Math.max(0, end - CHUNK);
      const head = Buffer.alloc(end - start);
      await h.read(head, 0, head.length, start);
      const buf = Buffer.concat([head, carry]);
      if (!toolId) {
        const line = lineWith(buf, `"backgroundTaskId":"${taskId}"`);
        toolId = line?.message?.content?.find?.((b: any) => b.type === "tool_result")?.tool_use_id;
      }
      if (toolId) {
        const line = lineWith(buf, `"type":"tool_use","id":"${toolId}"`);
        const input = line?.message?.content?.find?.((b: any) => b.id === toolId)?.input;
        if (input) return { title: input.description || input.command || "Background job", command: input.command ?? "" };
      }
      const oldest = buf.toString("latin1", 0, buf.length).match(/"timestamp":"([^"]+)"/);
      if (oldest && Date.parse(oldest[1]) < born - 120_000) return undefined;
      // Keep the cut line at the front so it is whole in the next round.
      const cut = buf.indexOf(10);
      carry = Buffer.from(buf.subarray(0, cut < 0 ? buf.length : cut + 1));
      end = start;
    }
    return undefined;
  } finally {
    await h.close();
  }
}

function lineWith(buf: Buffer, needle: string): any {
  for (let at = buf.lastIndexOf(needle); at >= 0; at = at ? buf.lastIndexOf(needle, at - 1) : -1) {
    const from = buf.lastIndexOf(10, at) + 1;
    const to = buf.indexOf(10, at);
    try {
      return JSON.parse(buf.toString("utf8", from, to < 0 ? buf.length : to));
    } catch {
      // half a line, or the text was only quoted somewhere
    }
  }
  return undefined;
}

export interface Step {
  text: string;
  since: number;
}

/** What Claude is doing right now: the last tool it called that has not come back yet. */
export async function currentStep(file: string): Promise<Step | undefined> {
  for (const size of [1 << 20, 12 << 20]) {
    const step = stepFrom(await tail(file, size));
    if (step) return step;
  }
  return undefined;
}

export function stepFrom(text: string): Step | undefined {
  const lines = text.split("\n");
  const back = new Set<string>();
  // Tools called together are separate lines of one message, and the first still open is the one running.
  let open: { step: Step; message: string } | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith("{")) continue;
    let d: any;
    try {
      d = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const since = Date.parse(d.timestamp);
    const content = d.message?.content;
    if (d.type === "user") {
      const results = Array.isArray(content) ? content.filter((b: any) => b.type === "tool_result") : [];
      results.forEach((b: any) => back.add(b.tool_use_id));
      if (!results.length) return open?.step ?? { text: "Thinking", since };
    }
    if (d.type === "assistant" && Array.isArray(content)) {
      if (open && d.message.id !== open.message) return open.step;
      const first = content.find((b: any) => b.type === "tool_use" && !back.has(b.id));
      if (first) open = { step: { text: say(first.name, first.input ?? {}), since }, message: d.message.id };
      else if (!open && content.some((b: any) => b.type === "tool_use" || b.type === "text")) return { text: "Thinking", since };
    }
  }
  return open?.step;
}

export function say(tool: string, input: any): string {
  const file = path.basename(input.file_path ?? input.notebook_path ?? "") || "a file";
  switch (tool) {
    case "AskUserQuestion": return input.questions?.[0]?.question ?? "Asking you a question";
    case "Read": return `Reading ${file}`;
    case "Write": return `Writing ${file}`;
    case "Edit":
    case "NotebookEdit": return `Editing ${file}`;
    case "Grep":
    case "Glob": return "Searching the files";
    case "WebSearch": return "Searching the web";
    case "WebFetch": return "Reading a web page";
    case "Skill": return `Using the ${input.skill ?? ""} skill`;
  }
  if (input.description) return String(input.description);
  const mcp = tool.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) return `Using ${mcp[1].replace(/[-_]+/g, " ")}: ${mcp[2].replace(/_/g, " ")}`;
  return `Using ${tool}`;
}
