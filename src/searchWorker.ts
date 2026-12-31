import { parentPort, workerData } from "worker_threads";
import { Library, search } from "./search";

// Reading a gigabyte of logs here keeps it off the thread Claude's own chats run on.
const library = new Library(workerData);
let ready = library.refresh();

parentPort!.on("message", async (m: { n: number; query?: string; refresh?: boolean; read?: string }) => {
  if (m.refresh) ready = ready.then(() => library.refresh());
  const total = await ready;
  const chats = library.all();
  const text = m.read && chats.find((c) => c.id === m.read)?.said.map((s) => `## ${s.you ? "You" : "Claude"}\n\n${s.text}`).join("\n\n");
  parentPort!.postMessage({ n: m.n, total, hits: m.query === undefined ? [] : search(chats, m.query), text });
});
