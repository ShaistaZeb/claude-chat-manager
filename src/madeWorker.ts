import { parentPort, workerData } from "worker_threads";
import { made } from "./made";

// Reading every log takes seconds, so it is done away from the thread Claude's own chats run on.
void made(workerData.logs, workerData.home, workerData.never).then((m) => parentPort!.postMessage(m));
