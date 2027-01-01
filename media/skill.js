const vscode = acquireVsCodeApi();
for (const button of document.querySelectorAll("button[data-act]"))
  button.addEventListener("click", () => {
    vscode.postMessage({ act: button.dataset.act });
    button.disabled = button.classList.contains("change"); // until it is done
  });
window.addEventListener("message", ({ data }) => {
  if (data.again) for (const button of document.querySelectorAll("button")) button.disabled = false;
});
