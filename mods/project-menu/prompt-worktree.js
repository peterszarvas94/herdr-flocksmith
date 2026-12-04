import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Popup, Select } from "gpui-base";
import { appHome, closeOverlay, exec, home, knownAgents, readTextFile, run, setShared, shared, spaces } from "herdr";
import { promptInput } from "./prompt-input.js";

const AGENTS = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
const DEFAULT_AGENT = "flocksmith.prompt-worktree.agent";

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
    const saved = shared(DEFAULT_AGENT);
    this.agentKey = Object.hasOwn(AGENTS, saved) ? saved : "opencode";
    this.agents = new Map();
    this.input = InputState.new({ placeholder: "What are you working on?" });
    this.input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.create(cx));
    this.handle = cx.focus_handle();
    this.agentHandle = cx.focus_handle();
    this.agentListHandle = cx.focus_handle();
    this.input.focus();
    cx.timer.after(600, () => { if (!this.busy && !this.agentOpen) this.input.focus(); });
    cx.spawn(async (cx) => {
      try {
        const source = spaces().find((s) => s.id === options.space);
        if (!source) throw new Error("The project space is no longer available.");
        const [agents, previous] = await Promise.all([
          knownAgents({ on: source.machine }),
          readTextFile(`${appHome()}/settings.json`).then((raw) => JSON.parse(raw ?? "{}").layouts?.["main-projects"]?.default_agent)
            .catch(() => undefined),
        ]);
        if (!Object.hasOwn(AGENTS, saved) && Object.hasOwn(AGENTS, previous)) this.agentKey = previous;
        this.agents = new Map(agents.map((agent) => [agent.key, agent]));
      } catch (error) {
        this.error = error.message || String(error);
      }
      this.agentsLoaded = true;
      cx.notify();
    });
  }

  chooseAgent(key, cx) {
    if (!this.agents.get(key)?.installed) return;
    this.agentKey = key;
    this.agentOpen = false;
    this.error = "";
    setShared(DEFAULT_AGENT, key);
    // Let Select finish restoring focus as the popup closes.
    cx.timer.after(20, () => { if (!this.agentOpen) this.input.focus(); });
    cx.notify();
  }

  agentPicker(t) {
    const keys = Object.keys(AGENTS);
    const available = keys.filter((key) => this.agents.get(key)?.installed);
    const show = (open, cx) => {
      if (this.busy) return;
      this.agentOpen = open;
      if (open) this.agentHighlight = available.includes(this.agentKey) ? this.agentKey : available[0];
      cx.notify();
    };
    const icon = (key) => {
      const agent = this.agents.get(key);
      return agent?.tint ? svg(agent.icon).size(14).text_color(t.foreground) : image(agent?.icon ?? `icons/${key}.svg`).size(14);
    };
    const trigger = h_flex().id("prompt-agent-trigger").w(180).h(32).px(9).gap(8).items_center().rounded(6).border_1().border_color(t.input)
      .bg(t.background).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.agentHandle.focus();
        show(!this.agentOpen, cx);
        if (this.agentOpen) cx.timer.after(20, () => { if (this.agentOpen) this.agentListHandle.focus(); });
      })
      .child(icon(this.agentKey))
      .child(div().flex_1().child(AGENTS[this.agentKey]))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).text_color(t.dim));
    const list = v_flex().id("prompt-agent-list").track_focus(this.agentListHandle).role("list")
      .w(180).p(4).bg(t.popover).rounded(6).border_1().border_color(t.border)
      .on_key_down((e, cx) => {
        if (e.key === "enter") {
          cx.stop_propagation();
          this.chooseAgent(this.agentHighlight, cx);
          return;
        }
        const step = e.key === "down" ? 1 : e.key === "up" ? -1 : 0;
        if (!step || !available.length) return;
        const at = available.indexOf(this.agentHighlight);
        this.agentHighlight = available[(at + step + available.length) % available.length];
        cx.stop_propagation();
        cx.notify();
      })
      .children(keys.map((key) => {
        const installed = this.agents.get(key)?.installed;
        return h_flex().id(`prompt-agent-${key}`).role("list_box_option").aria_selected(this.agentKey === key)
          .h(30).px(7).gap(7).items_center().rounded(4).text_color(installed ? t.foreground : t.dim)
          .when(key === this.agentHighlight, (el) => el.bg(t.selected).aria_active_descendant())
          .when(installed, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.chooseAgent(key, cx)))
          .child(icon(key)).child(div().flex_1().child(AGENTS[key]))
          .when(!installed, (el) => el.child(div().text_size(10).child(this.agentsLoaded ? "Not installed" : "…")));
      }));
    return Select.new("prompt-agent").accessibility_label("Agent")
      .open(Boolean(this.agentOpen)).track_focus(this.agentHandle).content_focus_handle(this.agentListHandle)
      .on_open_change(show)
      .on_confirm((_e, cx) => this.chooseAgent(this.agentHighlight, cx))
      .child(Popup.new("prompt-agent-options", trigger).anchor("top_left")
        .when(this.agentOpen, (el) => el.content(list)));
  }

  create(cx) {
    const task = this.input.value().trim();
    const agent = this.agents.get(this.agentKey);
    if (!task || this.busy || !agent?.installed) return;
    this.busy = "Naming worktree…";
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { space, folder, overlay } = this.options;
        const source = spaces().find((s) => s.id === space);
        if (!source || !folder) throw new Error("The project space is no longer available.");
        const on = source.machine ?? null, timeout = 120000;
        const [checkouts, root] = await Promise.all([
          checked("git", ["worktree", "list", "--porcelain", "-z"], { cwd: folder, on }),
          worktreeRoot(on),
        ]);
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
    const ready = Boolean(this.input.value().trim()) && !this.busy && this.agents.get(this.agentKey)?.installed;
    const button = (id, label, primary) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().child(label);
    return v_flex().id("prompt-worktree").track_focus(this.handle).w_full().p(18).gap(12)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (this.agentOpen) {
          this.agentOpen = false;
          this.agentHandle.focus();
          cx.notify();
        } else if (!this.busy) closeOverlay(this.options.overlay);
      })
      .child(div().text_size(15).font_semibold().child("New worktree from prompt"))
      .child(promptInput(this.input, t, t.accent, this.busy))
      .child(h_flex().items_center().justify_between().child(div().text_size(12).text_color(t.dim).child("Agent"))
        .child(this.agentPicker(t)))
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
