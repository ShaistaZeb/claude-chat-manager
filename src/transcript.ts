import * as fs from "fs";
import * as path from "path";

// Transcripts reach a gigabyte, so nothing here ever reads one from the start.
const CHUNK = 8 << 20;

export async function tail(file: string, bytes: number): Promise<string> {
  const h = await fs.promises.open(file, "r");
  try {
    const { size } = await h.stat();
    return (await part(h, Math.max(0, size - bytes), size)).toString("utf8");
  } finally {
    await h.close();
  }
}

async function part(h: fs.promises.FileHandle, from: number, to: number): Promise<Buffer> {
  const buf = Buffer.alloc(to - from);
  const { bytesRead } = await h.read(buf, 0, buf.length, from);
  return buf.subarray(0, bytesRead);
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

const MARKS = ['"backgroundTaskId":"', "<task-id>", '"task_id":"'];

/** The lines holding any of these, in order, found without turning the rest of the log into text. */
function* linesWith(buf: Buffer, marks: string[]) {
  const next = marks.map((m) => buf.indexOf(m));
  for (;;) {
    const at = Math.min(...next.map((n) => (n < 0 ? Infinity : n)));
    if (at === Infinity) return;
    const end = buf.indexOf(10, at);
    yield buf.toString("utf8", buf.lastIndexOf(10, at) + 1, end);
    next.forEach((n, i) => n >= 0 && n < end && (next[i] = buf.indexOf(marks[i], end)));
  }
}

/**
 * Background jobs as the chat's own log tells them, for systems that do not say which programs hold
 * which files. After the first look it reads only what is new.
 */
export class Ledger {
  private chats = new Map<string, { read: number; jobs: Map<string, { id: string; output: string; started: number }> }>();

  async running(file: string, since: number) {
    let c = this.chats.get(file);
    const h = await fs.promises.open(file, "r");
    try {
      const { size } = await h.stat();
      if (!c || size < c.read) this.chats.set(file, (c = { read: 0, jobs: new Map() }));
      let carry = Buffer.alloc(0);
      for (let at = c.read; at < size; ) {
        const buf = Buffer.concat([carry, await part(h, at, Math.min(size, at + CHUNK))]);
        if (buf.length === carry.length) break;
        at += buf.length - carry.length;
        const whole = buf.lastIndexOf(10) + 1;
        c.read += whole;
        carry = buf.subarray(whole);
        for (const line of linesWith(buf.subarray(0, whole), MARKS)) this.line(c.jobs, line);
      }
    } finally {
      await h.close();
    }
    // A chat that was opened again has new programs, so jobs from before that are gone.
    return [...c.jobs.values()].filter((j) => j.started >= since);
  }

  private line(jobs: Map<string, { id: string; output: string; started: number }>, line: string) {
    let d: any;
    try {
      d = JSON.parse(line);
    } catch {
      return;
    }
    const id = d.toolUseResult?.backgroundTaskId;
    if (d.type === "user" && id) {
      const output = JSON.stringify(d.message?.content ?? "").match(/written to: (.+?\.output)/)?.[1];
      if (output) jobs.set(id, { id, output: output.replace(/\\{2,}/g, "\\"), started: Date.parse(d.timestamp) });
    }
    if (d.type === "queue-operation") for (const m of String(d.content).matchAll(/<task-id>([^<]+)<\/task-id>/g)) jobs.delete(m[1]);
    if (d.type === "assistant" && Array.isArray(d.message?.content)) for (const b of d.message.content) if (b.name === "TaskStop") jobs.delete(b.input?.task_id);
  }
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
