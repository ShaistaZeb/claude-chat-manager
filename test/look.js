// Prints what the panel would show for the chats open on this computer now.
const { Probe } = require("../out/probe");
const { screen, statusBar } = require("../out/words");
(async () => {
  const p = new Probe();
  for (let i = 0; i < 2; i++) {
    const t = performance.now();
    const snap = await p.look();
    console.log(`look ${i + 1}: ${Math.round(performance.now() - t)} ms`);
    if (i) console.log(JSON.stringify({ bar: statusBar(snap), ...screen(snap) }, null, 1));
  }
})();
