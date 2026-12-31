// Makes chat-manager.vsix from a copy that holds only what people need. Run: npm run package
// An extension's page shows pictures only from https addresses. Until package.json names a public repository to load the
// videos from, that page says where to see them instead: "How to Use It" shows the whole text with its videos.
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const here = path.join(__dirname, "..");
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "pack-"));
const run = (program, args) => execFileSync(program, args, { cwd: here, stdio: "inherit", shell: process.platform === "win32" });
const { scripts, devDependencies, ...about } = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8"));
try {
  run("npx", ["tsc", "-p", ".", "--noEmit"]);
  run("npm", ["run", "build"]);
  for (const f of ["README.md", "CHANGELOG.md", "LICENSE", "media", "dist", "docs"]) fs.cpSync(path.join(here, f), path.join(stage, f), { recursive: true });
  fs.copyFileSync(path.join(here, "README.md"), path.join(stage, "guide.md"));
  fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify(about, null, 2));
  const args = ["@vscode/vsce", "package", "--no-dependencies", "--out", path.join(here, "chat-manager.vsix")];
  if (!about.repository) {
    const readme = path.join(stage, "README.md");
    const text = fs.readFileSync(readme, "utf8");
    const where = "To see each part in a short video, run **Claude Chats: How to Use It** from the Command Palette.";
    fs.writeFileSync(readme, text.replace(/^!\[.*\]\(docs\/.*\)\n\n/gm, "").replace("\n## ", `\n${where}\n\n## `));
    args.push("--allow-missing-repository", "--no-rewrite-relative-links");
  }
  execFileSync("npx", args, { cwd: stage, stdio: "inherit", shell: process.platform === "win32" });
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
