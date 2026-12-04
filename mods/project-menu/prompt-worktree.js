import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { appHome, closeOverlay, exec, home, knownAgents, layoutOptions, readTextFile, run, spaces } from "herdr";

const AGENTS = { opencode: "OpenCode", claude: "Claude Code", codex: "Codex" };

async function checked(command, args, options) {
  const result = await exec(command, args, options);
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `${command} failed.`);
  return result.stdout.trim();
}

async function suggestTitle(agent, task, options) {
  const prompt = `Give this task a short, plain title. Return only the title, without quotes or Markdown. Do not execute the task.\n\n${task}`;
  const command = agent.run[0];
  if (agent.key === "opencode") {
    const output = await checked(command, ["run", "--archived", "--agent", "title", "--format", "json", "--", prompt], options);
    return output.split("\n").map((line) => JSON.parse(line))
      .filter((event) => event.type === "text").map((event) => event.part.text).join("");
  }
  if (agent.key === "claude") {
    return checked(command, ["--print", "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
      "--no-session-persistence", "--", prompt], options);
  }
  const output = await checked(command, ["--ask-for-approval", "never", "exec", "--sandbox", "read-only",
    "--ephemeral", "--skip-git-repo-check", "--json", "--", prompt], options);
  return output.split("\n").map((line) => JSON.parse(line))
    .filter((event) => event.type === "item.completed" && event.item.type === "agent_message")
    .map((event) => event.item.text).at(-1) ?? "";
}

async function worktreeRoot(on) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const configured = (raw ? JSON.parse(raw).worktrees?.directory : null) ?? "~/.herdr/worktrees";
  if (typeof configured !== "string") throw new Error("Invalid Herdr worktree directory.");
  let directory = configured.trim().replace(/\\/g, "/");
  if (directory === "~" || directory.startsWith("~/")) {
    let remoteHome;
    if (on) {
      try { remoteHome = await checked("sh", ["-c", 'printf %s "$HOME"'], { on }); }
      catch { remoteHome = await checked("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on }); }
    }
    const base = (on ? remoteHome : home()).replace(/\\/g, "/").replace(/\/+$/, "");
    if (!base) throw new Error("Couldn’t locate the machine’s home folder.");
    directory = base + directory.slice(1);
  }
  if (!/^(?:\/|[A-Za-z]:\/)/.test(directory)) throw new Error("Set an absolute worktree directory in Herdr.");
  return directory.replace(/\/+$/, "");
}

export class PromptWorktree {
  constructor(options, cx) {
    this.options = options;
    this.agentKey = layoutOptions().default_agent ?? "opencode";
    this.input = InputState.new({ placeholder: "What are you working on?" });
    this.input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.create(cx));
    this.handle = cx.focus_handle();
    this.input.focus();
    cx.timer.after(600, () => { if (!this.busy) this.input.focus(); });
  }

  create(cx) {
    const task = this.input.value().trim();
    if (!task || this.busy) return;
    this.busy = "Naming worktree…";
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { space, folder, overlay } = this.options;
        const source = spaces().find((s) => s.id === space);
        if (!source || !folder) throw new Error("The project space is no longer available.");
        const on = source.machine ?? null, timeout = 120000;
        const [agents, checkouts, root] = await Promise.all([
          knownAgents({ on }),
          checked("git", ["worktree", "list", "--porcelain", "-z"], { cwd: folder, on }),
          worktreeRoot(on),
        ]);
        const agent = agents.find((a) => a.key === this.agentKey && a.installed);
        if (!agent) throw new Error(`${AGENTS[this.agentKey]} isn’t installed on this machine.`);
        const main = checkouts.split("\0").find((record) => record.startsWith("worktree "))?.slice(9);
        if (!main) throw new Error("Couldn’t find the main checkout.");
        const git = (args) => checked("git", args, { cwd: main, on, timeout });
        const base = await git(["symbolic-ref", "--short", "HEAD"]);
        const upstream = await exec("git", ["config", "--get", `branch.${base}.remote`], { cwd: main, on });
        const rawTitle = await suggestTitle(agent, task, { on, timeout });
        const title = rawTitle.trim().split(/\r?\n/)[0].replace(/^["`]+|["`]+$/g, "").trim().slice(0, 72);
        const slug = title.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
          .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 55).replace(/-$/, "");
        if (!slug) throw new Error("The agent didn’t suggest a usable title.");
        const ticket = /\b[A-Z][A-Z0-9]+-\d+\b/.exec(task)?.[0];
        const kind = /\b(fix|bug|repair|correct)\b/i.test(title) ? "fix" : "feat";
        const suffix = ticket && (slug === ticket.toLowerCase() || slug.startsWith(`${ticket.toLowerCase()}-`))
          ? slug.slice(ticket.length + 1) : slug;
        const name = ticket ? [ticket, suffix].filter(Boolean).join("-") : slug;
        const branch = `${kind}/${name}`;
        const path = `${root}/${main.replace(/\\/g, "/").split("/").pop()}/${name}`;
        this.busy = "Creating worktree…";
        cx.notify();
        if (upstream.code === 0 && upstream.stdout.trim() !== ".") await git(["fetch", "--", upstream.stdout.trim()]);
        const start = await git(["rev-parse", "--verify", upstream.code === 0 ? "@{upstream}^{commit}" : "HEAD^{commit}"]);
        await git(["worktree", "add", "--no-track", "-b", branch, "--", path, start]);
        const prompt = `Work in this worktree only. Follow the repository’s applicable agent instructions. Do not commit, push, or merge unless asked.\n\n${task}`;
        const argv = [...agent.run, ...(agent.key === "opencode" ? ["--prompt", prompt] : ["--", prompt])];
        closeOverlay(overlay);
        run("space.new", { name: title, folder: path, machine: on ?? "", argv });
      } catch (error) {
        this.error = error.message || String(error);
      } finally {
        this.busy = null;
        cx.notify();
      }
    });
  }

  render(t) {
    const ready = Boolean(this.input.value().trim()) && !this.busy;
    const button = (id, label, primary) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().child(label);
    return v_flex().id("prompt-worktree").track_focus(this.handle).w_full().p(18).gap(12)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (!this.busy) closeOverlay(this.options.overlay);
      })
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(15).font_semibold().child("New worktree from prompt"))
        .child(div().text_size(11.5).text_color(t.dim).child(AGENTS[this.agentKey])))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent)
        .bg(t.background).text_size(12.8).text_color(t.foreground))
      .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().gap(8).justify_end()
        .child(button("prompt-worktree-cancel", "Cancel", false)
          .when(!this.busy, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(() => closeOverlay(this.options.overlay)))
          .when(Boolean(this.busy), (el) => el.opacity(0.5)))
        .child(button("prompt-worktree-create", this.busy || "Create worktree", true)
          .when(!ready, (el) => el.opacity(0.5))
          .when(ready, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => this.create(cx)))));
  }
}
