import { parentPort, workerData } from "worker_threads";
import { Library, search } from "./search";

// Reading a gigabyte of logs here keeps it off the thread Claude's own chats run on.
const library = new Library(workerData);
let ready = library.refresh();
let newest = 0;

parentPort!.on("message", async (m: { n: number; query?: string; refresh?: boolean; read?: string }) => {
  if (m.query !== undefined) newest = m.n;
  if (m.refresh) ready = ready.then(() => library.refresh());
  const total = await ready;
  // Let letters typed meanwhile arrive, so only the last of them is searched for.
  await new Promise(setImmediate);
  const chats = library.all();
  const text = m.read && chats.find((c) => c.id === m.read)?.said.map((s) => `## ${s.you ? "You" : "Claude"}\n\n${s.text}`).join("\n\n");
  const hits = m.query === undefined || m.n < newest ? [] : search(chats, m.query, library.vocabulary);
  parentPort!.postMessage({ n: m.n, total, hits, text });
});
