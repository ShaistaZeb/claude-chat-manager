import * as vscode from "vscode";
import type { Bar } from "./words";

const FRAME = 150;
const two = (n: number) => String(n).padStart(2, "0");

/** The loader in the bottom bar. */
export class Loader {
  private item = vscode.window.createStatusBarItem("claudeChats", vscode.StatusBarAlignment.Left, 0);
  private bar?: Bar;
  private frame = 0;
  private timer?: NodeJS.Timeout;
  private focus = vscode.window.onDidChangeWindowState(() => this.move());

  constructor() {
    this.item.name = "Claude Chats";
    this.item.command = "claudeChats.show";
  }

  show(bar: Bar) {
    this.bar = bar;
    if (bar.empty) this.item.hide();
    else this.item.show();
    this.item.tooltip = bar.tip;
    this.item.accessibilityInformation = { label: `Claude Chats: ${bar.text}` };
    this.item.backgroundColor = bar.asks ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
    this.draw();
    this.move();
  }

  dispose() {
    clearInterval(this.timer);
    this.focus.dispose();
    this.item.dispose();
  }

  private draw() {
    if (!this.bar) return;
    const { asks, loader, text } = this.bar;
    const icon = asks ? "bell-dot" : loader === "moving" ? `claude-chats-run-${two(this.frame)}` : loader !== undefined ? `claude-chats-bar-${two(Math.round(loader * 40))}` : "check";
    this.item.text = `$(${icon}) ${text}`;
  }

  /** The sliding piece moves only while there is something to slide for and somebody to see it. */
  private move() {
    const still = vscode.workspace.getConfiguration("workbench").get("reduceMotion") === "on";
    const run = this.bar?.loader === "moving" && vscode.window.state.focused && !still;
    if (!run) {
      clearInterval(this.timer);
      this.timer = undefined;
    } else {
      this.timer ??= setInterval(() => {
        this.frame = (this.frame + 1) % 24;
        this.draw();
      }, FRAME);
    }
  }
}
