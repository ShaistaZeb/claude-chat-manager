const vscode = acquireVsCodeApi();
// Only the buttons at the top are ours. Text from elsewhere can hold some that look the same.
const ours = document.querySelector("header").querySelectorAll("button[data-act]");
for (const button of ours)
  button.addEventListener("click", () => {
    vscode.postMessage({ act: button.dataset.act });
    button.disabled = button.classList.contains("change"); // until it is done
  });
window.addEventListener("message", ({ data }) => {
  if (data.again) for (const button of ours) button.disabled = false;
});
