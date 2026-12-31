const vscode = acquireVsCodeApi();
for (const button of document.querySelectorAll("button[data-does]"))
  button.addEventListener("click", () => {
    vscode.postMessage({ does: button.dataset.does });
    if (button.dataset.does !== "change") return;
    button.disabled = true;
    setTimeout(() => (button.disabled = false), 20_000); // in case it went wrong
  });
