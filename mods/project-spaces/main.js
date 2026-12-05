// Modified from Herdr's stock Spaces mod to show foldable worktree, tab, and pane trees.
// Workspace spaces: stable colored avatars, worktrees under their project,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Button, Popover, ScrollHandle } from "gpui-base";
import { appHome, checking, spaces, machines, panes, terminals, focused, run, openOverlay, exec, hc, notify, readTextFile, theme, shared, setShared, watchFolder, window, layout, layoutOptions, nextCommand, props, writeTextFile } from "herdr";
import { ProjectIconPicker, ProjectIconMenu, avatarColor, projectIcon, iconTile, iconBackground } from "./project-icons.js";
import { projectGroups, groupMember } from "./project-groups.js";
import { regenerateTitle } from "./agent-title.js";
import { closeSelection } from "./close-selection.js";

const REGENERATING = "nested-trees.regenerating";
const PROJECT_ORDER = "flocksmith.project-order";
const PROJECT_CHILD_INDENT = 27;
const spacesView = (options) => options.spaces_view ?? (options.spaces_tree === false ? "list" : "tree");

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const iconKey = ({ w, g, project, projectGroup }) =>
  projectGroup ?? project?.repo ?? g?.repo ?? JSON.stringify([w.machine, "space", w.id]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

async function gitOutput(args, options) {
  const result = await exec("git", args, options);
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || "Git command failed.");
  return result.stdout.trimEnd();
}

async function upstreamOf(ref, options) {
  const output = await gitOutput(["for-each-ref", "--format=%(refname)%09%(upstream:remotename)%09%(upstream:remoteref)", "--", ref], options);
  // for-each-ref also matches refs below this path; use the exact branch.
  const fields = output.split("\n").map(line => line.split("\t")).find(([name]) => name === ref);
  return fields && { remote: fields[1], target: fields[2] };
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const SPACE_COLORS = Object.keys(MARK);

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// A terminal-backed helper can need attention without having a pane of its own.
function blockedTerminals(list) {
  const parents = new Map(list.filter((terminal) => terminal.state === "live")
    .map(({ address, parent }) => [address, parent]));
  const blocked = new Set();
  for (const terminal of list) {
    if (terminal.state !== "live" || !["blocked", "error"].includes(terminal.status)) continue;
    for (let id = terminal.address; id && !blocked.has(id); id = parents.get(id)) blocked.add(id);
  }
  return blocked;
}

function needsYou(t) {
  return div().flex_none().px(5).rounded(4).bg(t.blocked + "26")
    .text_size(10.5).text_color(t.blocked).child("Needs you");
}

// Under each space: its tabs, and a tab's panes when it has more than one.
// Drops the status glyph or spinner an agent puts before its title ("✦  Working").
const cleanTitle = (s) => (s ?? "").replace(/^[^\p{L}\p{N}~/\[("']+/u, "").trim();
const pathy = (s) => /^[~/]|@[\w.-]+:/.test(s);
// A pane reads "program · what it's doing": an agent's own title, else the folder it's in.
// The folder goes when it's the space's own name: the row is under that space already.
function paneText(p, space) {
  if (!p.terminal) return { name: p.name || p.title || p.mod || "Panel", more: null };
  const prog = p.program?.name ?? "";
  const title = cleanTitle(p.title);
  const id = p.terminal.split("/").pop();
  const told = title && title !== prog && title !== p.terminal && title !== id && title.toLowerCase() !== p.program?.key && !pathy(title) ? title : null;
  const folder = p.cwd ? (p.cwd.replace(/\/+$/, "").split("/").pop() || "/") : null;
  const where = folder && folder !== space ? folder : null;
  return { name: p.name || prog || title || "Terminal", more: told ?? where };
}
// A continuous trunk for siblings (├), ending at the last child (└).
const guides = (lines, h, t) => lines.flatMap(({ x, end, tick }) => [
  div().absolute().left(x).top(0).w(1.5).h(h === null ? (end ? "50%" : "100%") : end ? h / 2 + 1 : h).bg(t.input),
  ...(tick ? [div().absolute().left(x).top(h === null ? "50%" : h / 2).w(tick).h(1.5).bg(t.input)] : []),
]);
function programIcon(p, t) {
  const pr = p?.program;
  if (!pr?.icon) return div().size(14).flex_none();
  return pr.tint ? svg(pr.icon).size(14).flex_none().text_color(t.muted) : image(pr.icon).w(14).h(14).flex_none();
}

export default class Spaces extends View {
  init(_props, cx) {
    const options = props();
    if (options?.projectIconMenu) {
      this.iconMenu = new ProjectIconMenu(options, cx);
      return;
    }
    if (options?.projectIconPicker) {
      this.iconPicker = new ProjectIconPicker(options, cx);
      return;
    }
    this.groupMembers = projectGroups(options?.project_groups);
    this.groupedRepos = new Map(); // space -> last displayed repo while its new cwd is checked
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.gitActions = new Map();
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.projectDrag = null;
    this.selectedRows = new Set();
    this.visibleRows = new Map();
    this.selectionAnchor = null;
    this.selectionPress = null;
    this.viewList = cx.focus_handle();
    this.viewOpen = false;
    if (!checking() && layout()?.options?.spaces_view) this.saveView();
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    try { this.spaceFolded = new Set(JSON.parse(localStorage.getItem("spaces.folded") ?? "[]")); } catch { this.spaceFolded = new Set(); }
    this.seen = [];
    this.removingProjects = new Map();
    this.titleRequests = new Set();
    // A previous app process may have exited with a title request in flight.
    if (shared(REGENERATING)?.length) setShared(REGENERATING, []);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command.startsWith("close-selection:")) {
          let targets;
          try { targets = JSON.parse(command.slice("close-selection:".length)); } catch { continue; }
          if (closeSelection(targets)) {
            this.selectedRows.clear();
            this.selectionAnchor = null;
          }
          cx.notify();
          continue;
        }
        if (command.startsWith("regenerate:")) {
          if (layoutOptions().sidebar_actions !== false) this.startTitleRequest(command.slice("regenerate:".length), cx);
          continue;
        }
        if (command.startsWith("remove:")) {
          const [repo, spaceIds] = JSON.parse(command.slice("remove:".length));
          const open = new Set(spaces().map((space) => space.id));
          this.removingProjects.set(repo, spaceIds);
          for (const id of spaceIds) {
            if (open.has(id)) run("space.close", { id, confirmed: true });
          }
        }
        if (command === "next" || command === "prev") {
          this.step(command === "next" ? 1 : -1);
        }
        cx.notify();
      }
    });
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  startTitleRequest(address, cx) {
    const pending = shared(REGENERATING) ?? [];
    if (pending.includes(address)) return;
    this.titleRequests.add(address);
    setShared(REGENERATING, [...pending, address]);
    cx.spawn(async (cx) => {
      try {
        await regenerateTitle(address, () => new Promise((resolve) => cx.timer.after(250, resolve)));
      } finally {
        if (this.titleRequests.delete(address)) {
          setShared(REGENERATING, (shared(REGENERATING) ?? []).filter((id) => id !== address));
        }
      }
    });
  }

  close() {
    if (!this.titleRequests?.size) return;
    setShared(REGENERATING, (shared(REGENERATING) ?? []).filter((id) => !this.titleRequests.has(id)));
    this.titleRequests.clear();
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      let main = top;
      if (repo !== `${top}/.git`) {
        const worktrees = await exec("git", ["worktree", "list", "--porcelain", "-z"], { cwd, on });
        const first = worktrees.code === 0 && worktrees.stdout.split("\0", 1)[0];
        main = first && first.startsWith("worktree ") ? first.slice(9) : null;
      }
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const ref = branch.code === 0 ? branch.stdout.trim() : null;
      const upstream = ref && (ahead > 0 || counts.code !== 0) ? await upstreamOf(ref, { cwd, on }) : null;
      const canPush = Boolean(upstream?.remote && upstream.remote !== "." && upstream.target?.startsWith("refs/heads/"));
      let publishRemote;
      if (counts.code !== 0 && upstream && !upstream.target) {
        const remotes = (await gitOutput(["remote"], { cwd, on })).split("\n").filter(Boolean);
        publishRemote = remotes.includes("origin") ? "origin" : (remotes.length === 1 ? remotes[0] : undefined);
      }
      const info = { name, top, main, ref, branch: ref?.replace(/^refs\/heads\//, "") ?? "(detached)", ahead, behind, canPush, upstream, publishRemote, repo: JSON.stringify([on, repo]), linked: main !== top };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu({ w, g, project, main, spaceIds, mainWorktree, tree }) {
    // In the flat list the main worktree row shows the project name.
    const renameLabel = mainWorktree ? (tree ? null : "Rename project") : "Rename";
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "project-menu", kind: "popup", width: 260, height: 260,
      props: project ? { project, main, spaceIds }
        : g?.linked ? { space: w.id, worktreeFolder: g.top, branch: g.branch !== "(detached)" ? g.branch : null }
        : { space: w.id, git: Boolean(g), folder: place(w, panes()), renameLabel } });
  }

  openMain(project) {
    run("space.new", { name: project.named ? project.name : "", folder: project.folder, machine: project.machine ?? "" });
  }

  step(direction) {
    const active = spaces().find((space) => space.active)?.id;
    const count = this.seen.length;
    const at = this.seen.findIndex(({ id }) => id === active);
    const start = at >= 0 ? at : direction > 0 ? -1 : count;
    for (let distance = 1; distance <= count; distance++) {
      const { id, shown } = this.seen[(start + direction * distance + count) % count];
      if (shown) { run("space.select", { id }); return; }
    }
  }

  // The project outlives its spaces. Use Git's common directory and machine to
  // group them, even when the only open space is a linked worktree.
  ordered(sp, ps, colors, stored, collapsed) {
    const expanded = !collapsed && this.view !== "default";
    const projectsOnly = this.view === "default";
    const list = sp.flatMap((w, i) => {
      const key = where(w, ps);
      if (!this.shown.has(w.id) && !(key in this.git) && Date.now() - (this.born[w.id] ??= Date.now()) <= 1500) return [];
      this.shown.add(w.id);
      const g = this.git[key];
      return [{ w, i, key, g }];
    });
    const projects = { ...stored };
    if (this.removingProjects.size) {
      const open = new Set(sp.map((space) => space.id));
      for (const [repo, spaceIds] of this.removingProjects) {
        if (spaceIds.some((id) => open.has(id))) continue;
        // Wait for Herdr to close the spaces so they don't re-add the project.
        delete projects[repo];
        this.removingProjects.delete(repo);
      }
    }
    const groups = new Map();
    const roots = [];
    const groupedRepos = new Map();
    for (const row of list) {
      const { w, g, key } = row;
      const pendingRepo = !(key in this.git) && this.groupedRepos.get(w.id);
      const known = g ? stored[g.repo] : stored[pendingRepo] ?? Object.values(stored)
        .find((project) => project.machine === w.machine && project.folder === w.folder);
      const repo = g?.repo ?? known?.repo;
      if (!g?.main && !known) { roots.push(row); continue; }
      if (groupMember(this.groupMembers, repo)) groupedRepos.set(w.id, repo);
      if (!groups.has(repo)) {
        const group = { repo, rows: [], main: null };
        groups.set(repo, group);
        roots.push(group);
      }
      const group = groups.get(repo);
      group.rows.push(row);
      if (!group.main && (g ? !g.linked : known.folder === w.folder)) {
        row.mainWorktree = true;
        group.main = row;
      }
    }
    this.groupedRepos = groupedRepos;
    if (this.options.keep_empty_projects !== false) {
      const inactive = Object.values(projects).filter(({ repo }) => !groups.has(repo)).sort((a, b) => a.index - b.index);
      for (const { repo, index } of inactive) {
        roots.splice(index, 0, { repo, rows: [], main: null });
      }
    }
    const statusOf = (rows) => ["blocked", "done", "working"].find((state) => rows.some(({ w }) => this.spaceStatus(w) === state));
    const header = (project, i, rows, main) => {
      const { repo, name, folder, machine } = project;
      const w = { id: `project-${repo}`, name, folder, machine, tabs: [] };
      return { w, i, project, main: main?.w.id, kids: rows.length, spaceIds: rows.map(({ w }) => w.id), status: statusOf(rows), children: [] };
    };
    const sections = new Map();
    const out = [];
    for (const [index, root] of roots.entries()) {
      if (!root.rows) { out.push(root); continue; }
      const { repo, rows, main } = root;
      const lead = main ?? rows[0];
      const known = stored[repo];
      const project = lead ? {
        repo,
        name: main?.w.named ? main.w.name : (lead.g?.name ?? known?.name ?? lead.w.name),
        named: main ? main.w.named : (known?.named ?? false),
        folder: lead.g?.main ?? known.folder,
        machine: lead.w.machine,
        color: known?.color ?? colors[lead.w.id] ?? "ansi6",
        index,
      } : known;
      if (!main && known?.named) project.name = known.name;
      projects[repo] = project;
      if (!expanded && !projectsOnly && rows.length) continue;
      const member = expanded && this.view === "tree" && groupMember(this.groupMembers, repo);
      const parent = member ? this.groupSection(sections, out, member.group, project, index) : header(project, index, rows, main);
      if (!member) out.push(parent);
      if (projectsOnly) {
        parent.selection = rows.find(({ w }) => w.active)?.w.id ?? main?.w.id ?? lead?.w.id;
        parent.w.active = rows.some(({ w }) => w.active);
        continue;
      }
      if (!rows.length) {
        if (member) parent.children.push({
          ...header(project, index, rows, main), label: "Main worktree", memberLabel: member.label, parent: parent.w.id, tree: true,
        });
        continue;
      }
      const children = main ? [main, ...rows.filter((row) => row !== main)] : rows;
      for (const row of children) parent.children.push({
        ...row, tree: true, parent: parent.w.id,
        label: row === main ? "Main worktree" : undefined,
        memberLabel: member?.label,
      });
    }
    if (JSON.stringify(projects) !== JSON.stringify(stored)) setShared("flocksmith.projects", projects);
    if (projectsOnly) return this.orderHeadings(out);
    if (!expanded) {
      for (const row of out.filter(({ project }) => project)) list.splice(row.i, 0, row);
      return list;
    }
    return this.orderHeadings(out).flatMap((row) => {
      if (!row.children) return [row];
      const { children } = row;
      return [
        row.projectGroup ? { ...row, kids: children.length, status: statusOf(children) } : row,
        ...children.map((child, i) => ({ ...child, last: i === children.length - 1 })),
      ];
    });
  }

  orderHeadings(rows) {
    const rank = new Map((shared(PROJECT_ORDER) ?? []).map((id, i) => [id, i]));
    const byMachine = new Map();
    for (const row of rows) {
      if (!row.children) continue;
      const machine = row.w.machine ?? null;
      if (!byMachine.has(machine)) byMachine.set(machine, []);
      byMachine.get(machine).push(row);
    }
    this.headings = new Map();
    for (const [machine, headings] of byMachine) {
      headings.sort((a, b) => (rank.get(a.w.id) ?? rank.size) - (rank.get(b.w.id) ?? rank.size));
      this.headings.set(machine, headings.map(({ w }) => w.id));
      byMachine.set(machine, headings.values());
    }
    // Keep standalone spaces in their own slots.
    return rows.map((row) => row.children ? byMachine.get(row.w.machine ?? null).next().value : row);
  }

  moveHeading(ids, from, to, after) {
    const reordered = ids.filter((id) => id !== from);
    reordered.splice(reordered.indexOf(to) + Number(after), 0, from);
    if (reordered.every((id, index) => id === ids[index])) return;
    // Preserve positions for projects that are hidden and headings on other machines.
    const visible = new Set(ids);
    const all = new Set([...(shared(PROJECT_ORDER) ?? []), ...ids]);
    const next = reordered.values();
    setShared(PROJECT_ORDER, [...all].map((id) => visible.has(id) ? next.next().value : id));
  }

  projectDropArea(el, row, id, onMove, onUp) {
    const machine = row.w.machine ?? null;
    const target = row.parent ?? row.w.id;
    const ids = this.view !== "default" ? this.headings?.get(machine) : null;
    const eligible = ids?.length > 1 && ids.includes(target);
    if (!eligible && !onUp) return el;

    const placement = (drag, e) => {
      if (!drag?.moved || !eligible || drag.machine !== machine || drag.id === target) return null;
      const sourceIndex = ids.indexOf(drag.id);
      if (sourceIndex === -1) return null;
      // A descendant moves the project past the entire branch it belongs to.
      return id === target ? e.local_position.y >= e.bounds.height / 2 : sourceIndex < ids.indexOf(target);
    };
    return el
      .on_mouse_move((e, cx) => {
        const drag = this.projectDrag;
        if (!drag?.moved) { onMove?.(e, cx); return; }
        const after = placement(drag, e);
        if (after === null || (drag.targetRow === id && drag.after === after)) return;
        drag.target = target;
        drag.targetRow = id;
        drag.after = after;
        cx.notify();
      })
      .on_hover((hovered, cx) => {
        const drag = this.projectDrag;
        if (hovered || drag?.targetRow !== id) return;
        drag.target = null;
        drag.targetRow = null;
        cx.notify();
      })
      .on_mouse_up("left", (e, cx) => {
        const drag = this.projectDrag;
        if (!drag?.moved) { onUp?.(e, cx); return; }
        const after = placement(drag, e);
        this.projectDrag = null;
        if (after !== null) this.moveHeading(ids, drag.id, target, after);
        cx.notify();
      });
  }

  groupSection(sections, out, group, project, i) {
    const { machine, folder } = project;
    const id = `project-group-${JSON.stringify([machine ?? null, group.id])}`;
    if (!sections.has(id)) {
      const w = { id, name: group.label, machine, folder, tabs: [] };
      const section = { w, i, projectGroup: `group:${group.id}`, children: [] };
      sections.set(id, section);
      out.push(section);
    }
    return sections.get(id);
  }

  spaceStatus(space) {
    return space.tabs.some((tab) => this.blockedTabs.has(tab.id)) ? "blocked" : space.status;
  }

  revealFocus(rows) {
    const focus = focused();
    const row = focus?.pane && rows.find(({ w, spaceIds }) => w.id === focus.space || (this.view === "default" && spaceIds?.includes(focus.space)));
    if (!row) return false;
    const machine = row.w.machine ?? null;
    const path = JSON.stringify([this.view, machine, row.parent, focus.space, focus.tab, focus.pane]);
    // Let someone manually fold the active branch until focus actually moves.
    if (path === this.focusPath) return false;
    this.focusPath = path;
    if (this.folded.delete(machine)) localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
    if (this.view === "default") return true;
    let unfolded = false;
    const parents = this.view === "tree" ? [row.parent, focus.space, `tab-${focus.tab}`] : [row.parent];
    for (const id of parents) {
      if (this.spaceFolded.delete(id)) unfolded = true;
    }
    if (unfolded) localStorage.setItem("spaces.folded", JSON.stringify([...this.spaceFolded]));
    return true;
  }

  selectionModifier(event) {
    return event.modifiers.control || (event.modifiers.platform && window()?.platform === "macos");
  }

  clearSelection(id, cx) {
    this.selectionAnchor = this.visibleRows.has(id) ? id : null;
    if (this.selectedRows.size) {
      this.selectedRows.clear();
      cx.notify();
    }
  }

  selectOnPress(id, event, cx) {
    this.selectionPress = null;
    const additive = this.selectionModifier(event);
    if ((!additive && !event.modifiers.shift) || !this.visibleRows.has(id)) return false;
    this.selectionPress = id;
    if (event.modifiers.shift) {
      const order = [...this.visibleRows.keys()];
      const at = order.indexOf(id);
      const anchor = order.indexOf(this.selectionAnchor);
      const start = anchor === -1 ? at : anchor;
      const range = order.slice(Math.min(start, at), Math.max(start, at) + 1);
      this.selectedRows = new Set(additive ? [...this.selectedRows, ...range] : range);
      if (anchor === -1) this.selectionAnchor = id;
    } else {
      this.selectionAnchor = id;
      if (!this.selectedRows.delete(id)) this.selectedRows.add(id);
    }
    cx.stop_propagation();
    cx.notify();
    return true;
  }

  selectionMenu(id, event, cx) {
    if (event.modifiers.control && window()?.platform === "macos") return this.selectOnPress(id, event, cx);
    if (!this.selectedRows.has(id)) {
      this.clearSelection(id, cx);
      return false;
    }
    const selection = [...this.visibleRows].filter(([key]) => this.selectedRows.has(key)).map(([, target]) => target);
    if (!selection.some((target) => target.space || target.spaceIds?.length)) return false;
    cx.stop_propagation();
    openOverlay({ mod: "project-menu", kind: "popup", width: 200, height: 100, props: { selection } });
    return true;
  }

  selectionStyle(el, id, t) {
    return el.when(this.selectedRows.has(id), (el) => el.bg(t.selected)
      .child(div().absolute().left(0).top(2).bottom(2).w(2).rounded(1).bg(t.accent)));
  }

  spaceTarget(row) {
    if (row.project) return { project: true, spaceIds: row.spaceIds };
    if (row.projectGroup) {
      return { project: true, spaceIds: row.children.flatMap((child) => child.project ? child.spaceIds : [child.w.id]) };
    }
    return { space: row.w.id };
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(rows, t, collapsed) {
    this.focusMoved = this.revealFocus(rows);
    this.seen = [];
    const draw = (rows, offset, machineFolded = false) => {
      const items = [];
      const { target, after } = this.projectDrag ?? {};
      let dropAt = -1;
      for (const r of rows) {
        const hidden = machineFolded || (!collapsed && this.spaceFolded.has(r.parent));
        const space = !r.project && !r.projectGroup;
        if (space || r.selection) this.seen.push({ id: r.selection ?? r.w.id, shown: !hidden });
        if (hidden) continue;
        if (r.w.active) this.activeAt = offset + items.length;
        if (collapsed) {
          this.visibleRows.set(r.w.id, this.spaceTarget(r));
          items.push(this.compact(r, t));
        } else {
          if (!(this.view === "list" && r.tree && r.w.tabs.length)) {
            this.visibleRows.set(r.w.id, this.spaceTarget(r));
            items.push(this.row(r, t));
            if (r.w.id === target) dropAt = items.length - 1;
          }
          if (space && this.view !== "default") items.push(...this.contents(r, t, offset + items.length));
          if (after && r.parent === target) dropAt = items.length - 1;
        }
      }
      if (dropAt >= 0) items[dropAt].child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(after, (line) => line.bottom(0))
        .when(!after, (line) => line.top(0)));
      return items;
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      return draw(rows, 0);
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
           .when(this.view !== "list" && folded && mine.some(({ w, status }) => (status ?? this.spaceStatus(w)) === "blocked"),
            (el) => el.child(needsYou(t)))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { draw(mine, before + 1, true); before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const body = mine.length ? draw(mine, before + 1 + guidance.length, folded)
        : folded ? [] : [loading(m) ? loadingRow(m) : cell(empty)];
      const items = [cell(head), ...guidance, ...body];
      before += items.length;
      return items;
    });
  }

  gitAction(action, g, on, cx) {
    const key = JSON.stringify([on, g.top]);
    if (this.gitActions.has(key)) return;
    this.gitActions.set(key, action);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const options = { cwd: g.top, on, timeout: 120000 };
        if (action === "pull") {
          await gitOutput(["pull", "--ff-only"], options);
        } else {
          const current = await gitOutput(["symbolic-ref", "-q", "HEAD"], options);
          if (current !== g.ref) throw new Error("The checked-out branch changed.");
          const upstream = await upstreamOf(g.ref, options);
          if (!upstream) throw new Error("The branch no longer exists.");
          const { remote, target } = upstream;
          if (action === "publish") {
            if (target) throw new Error("This branch already has an upstream.");
            await gitOutput(["push", "--no-follow-tags", "--set-upstream", "--", g.publishRemote, `${g.ref}:${g.ref}`], options);
          } else {
            if (remote !== g.upstream?.remote || target !== g.upstream?.target) {
              throw new Error("The upstream branch changed.");
            }
            await gitOutput(["push", "--no-follow-tags", "--", remote, `${g.ref}:${target}`], options);
          }
        }
      } catch (error) {
        notify({ title: `Couldn’t ${action}`, body: error.message, level: "warning" });
      } finally {
        this.gitActions.delete(key);
        this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === g.repo), cx);
        cx.notify();
      }
    });
  }

  gitButton(action, label, tooltip, busyLabel, color, g, w, t, busy) {
    const active = busy === action;
    const description = active ? busyLabel : tooltip;
    return Button.new(`${action}-${w.id}`).h(20).min_w(20).px(3).flex_none()
      .flex().items_center().justify_center().rounded(4).border_1().border_color(t.input).text_color(color)
      .accessibility_label(description).tooltip(description).disabled(Boolean(busy))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => this.gitAction(action, g, w.machine ?? null, cx))
      .child(active ? svg("mods/workspace-chrome/spinner.svg").size(11).spin(900) : label);
  }

  // Linked worktrees show their branch in the row label. For other spaces,
  // hide a branch already named by the space, and the usual master/main.
  gitTail(g, tree, w, t, showMember) {
    const { name, machine: on = null } = w;
    const busy = this.gitActions.get(JSON.stringify([on, g.top]));
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const hideBranch = g.linked || same(raw) || raw === "master" || raw === "main";
    const branch = hideBranch ? "" : raw;
    const repo = tree || g.linked || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .when(g.linked, (el) => el.flex_1().min_w(0))
      .when(!g.linked, (el) => el.flex_auto().min_w(where && !tree ? SIDE_MIN : 0)
        .when(showMember, (el) => el.flex_shrink(0)))
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate()
        .when(showMember, (el) => el.w(0).flex_grow(1))
         .when(showMember, (el) => el.tooltip(where)).child(where)))
      .when((g.ahead > 0 && g.canPush) || busy === "push", (el) => el.child(
        this.gitButton("push", `↑${g.ahead}`, "Push commits to upstream", "Pushing…", t.ansi2, g, w, t, busy)))
      .when(g.ahead > 0 && !g.canPush && busy !== "push", (el) => el.child(
        div().flex_none().text_color(t.ansi2).child(`↑${g.ahead}`)))
      .when(g.publishRemote || busy === "publish", (el) => el.child(
        this.gitButton("publish", "↑", `Publish branch to ${g.publishRemote}`, "Publishing…", t.ansi2, g, w, t, busy)))
      .when(g.behind > 0 || busy === "pull", (el) => el.child(
        this.gitButton("pull", `↓${g.behind}`, "Pull commits (fast-forward only)", "Pulling…", t.ansi1, g, w, t, busy)));
  }

  editIcon(row, fill) {
    const { w, g, project, projectGroup } = row;
    const root = project?.folder ?? g?.top ?? (projectGroup ? w.folder : null);
    openOverlay({
      mod: "project-spaces", kind: "popup", width: 264, height: 260,
      props: {
        projectIconMenu: true, project: iconKey(row), projectGroup: Boolean(projectGroup), grouped: Boolean(project),
        space: w.id, label: g?.name || w.name, root, folder: root ?? place(w, panes()), machine: w.machine, fill,
      },
    });
  }

  avatar(row, fill, t) {
    const { w, tree, project } = row;
    const tile = h_flex().size(18).flex_none().items_center().justify_center();
    if (this.options.project_icons !== false && tree && !project) {
      return tile.child(svg("mods/workspace-chrome/branch.svg").size(13).text_color(t.dim));
    }
    const key = iconKey(row);
    const icon = this.options.project_icons === false ? null : projectIcon(key);
    return tile.id(`project-icon-${w.id}`).rounded(5).overflow_hidden()
      .when(!icon, (el) => el.bg(fill))
      .text_size(10.5).font_bold().text_color("#ffffff")
      .when(this.options.project_icons !== false, (el) => el.tooltip("Right-click for icon and color").on_mouse_down("right", (event, cx) => {
        if (this.selectionMenu(w.id, event, cx)) return;
        cx.stop_propagation();
        this.editIcon(row, fill);
      }))
      .child(icon ? iconTile(icon, iconBackground(key), fill, 18) : spaceAvatar(w.name));
  }

  row(row, t) {
    const { w, i, g, tree, last, status, kids, project, projectGroup, memberLabel, label = g?.linked ? g.branch : w.name } = row;
    const heading = project || projectGroup;
    const height = rowHeight({ tree });
    const machine = w.machine ?? null;
    const flat = this.view === "list";
    const ids = heading && !tree && this.view !== "default" ? this.headings.get(machine) : null;
    const draggable = ids?.length > 1;
    const drag = this.projectDrag;
    const activate = (cx) => {
      if (row.selection) run("space.select", { id: row.selection });
      else if (kids) this.toggleFold(w.id, cx);
      else this.openMain(project);
    };
    const on = w.active;
    const open = !this.spaceFolded.has(w.id);
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = this.options.project_icons === false ? SPACE_COLORS[i % SPACE_COLORS.length]
      : projectGroup ? avatarColor({ projectGroup: true, project: projectGroup }) : project?.color ?? colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const el = v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .when(g?.linked, (el) => el.min_h(height).py(4))
      .when(!g?.linked, (el) => el.h(height))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .when(heading, (el) => el.cursor_pointer()
        .when(!kids, (el) => el.tooltip("Open main worktree")))
      .when(heading && !draggable, (el) => el.on_click((_e, cx) => {
        if (this.selectionPress !== w.id) activate(cx);
      }))
      .when(draggable, (el) => el.cursor_grab()
        .when(drag?.id === w.id && drag.moved, (el) => el.cursor_grabbing().opacity(0.5)))
      .on_mouse_down("left", (e, cx) => {
        if (this.selectOnPress(w.id, e, cx)) return;
        this.clearSelection(w.id, cx);
        if (draggable) this.projectDrag = { id: w.id, machine, start: e.position, moved: false, target: null };
        if (!heading) {
          this.pressed = w.id;
          this.over = w.id;
        }
      })
      .on_mouse_down("right", (event, cx) => {
        if (this.selectionMenu(w.id, event, cx)) return;
        if (!projectGroup) this.menu(row);
        else if (this.options.project_icons !== false) this.editIcon(row, fill);
      })
      .when(tree && !flat, (el) => el.children(guides([{ x: 17, tick: 14, end: last }], g?.linked ? null : height, t)))
      .child(
        h_flex()
          .gap(memberLabel ? 6 : 9)
          .items_center()
          .when(tree, el => el.pl(PROJECT_CHILD_INDENT))
          .child(this.avatar(row, fill, t))
          .child(div().flex_initial().min_w(SIDE_MIN).text_color(project && !kids ? t.muted : t.foreground)
            .when(g?.linked, (el) => el.whitespace_normal())
            .when(!g?.linked, (el) => el.truncate()
              .when(tree && !memberLabel, (el) => el.flex_shrink(0).max_w(130)))
            .when(Boolean(g?.linked || memberLabel), (el) => el.tooltip(label))
            .when(Boolean(memberLabel), (el) => el.min_w(0)).child(label))
          .when(Boolean(memberLabel), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(memberLabel)))
          .child(g && this.options.git_controls !== false ? this.gitTail(g, tree, { ...w, name: label }, t, Boolean(memberLabel)) : div().flex_1())
          .when((this.view === "tree" && w.tabs.length > 0) || (this.view !== "default" && kids > 0),
             (el) => el.child(this.foldButton(w.id, open, heading ? status : this.spaceStatus(w), t))),
      );
    const selectable = this.selectionStyle(el, w.id, t);
    if (heading) {
      return this.projectDropArea(selectable, row, w.id, null, draggable ? (_e, cx) => {
        if (this.projectDrag?.id !== w.id) return;
        this.projectDrag = null;
        activate(cx);
      } : null);
    }
    return this.projectDropArea(selectable, row, w.id, (_e, cx) => {
      const source = spaces().find(s => s.id === this.pressed);
      const over = source && (source.machine ?? null) === machine ? w.id : null;
      if (this.pressed !== null && this.over !== over) {
        this.over = over;
        cx.notify();
      }
    }, (_e, cx) => {
      const from = this.pressed;
      const over = this.over;
      this.pressed = null;
      this.over = null;
      if (from !== null && over === w.id && from !== w.id) {
        const index = spaces().findIndex(s => s.id === w.id);
        if (index !== -1) run("space.move", { id: from, index: index + 1 });
      } else if (from === w.id) run("space.select", { id: w.id });
      cx.notify();
    });
  }

  toggleFold(id, cx) {
    if (!this.spaceFolded.delete(id)) this.spaceFolded.add(id);
    localStorage.setItem("spaces.folded", JSON.stringify([...this.spaceFolded]));
    this.pressed = null;
    this.over = null;
    cx.notify();
  }

  // Presses stop here so the row doesn't drag or select.
  foldButton(id, open, status, t) {
    return h_flex()
      .id(`fold-${id}`)
      .h(18)
      .px(3)
      .gap(4)
      .flex_none()
      .items_center()
      .rounded(4)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => {
        if (this.projectDrag) return;
        cx.stop_propagation();
        this.toggleFold(id, cx);
      })
      // Folded, it still says when something in it needs you.
      .when(!open && status === "blocked", (el) => el.child(needsYou(t)))
      .when(!open && (status === "working" || status === "done"), (el) => el.child(status === "working"
        ? svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)
        : div().flex_none().text_color(tone(t, status)).child(glyph(status))))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none());
  }

  // A tab with several panes lists them under it; a tab with one shows
  // that pane's program. Click goes there.
  contents(r, t, offset) {
    const { w, tree } = r;
    const flat = this.view === "list";
    if (!flat && this.spaceFolded.has(w.id)) return [];
    const checkout = tree && r.g ? base(r.g.top) : w.name;
    const worktreeLabel = flat && tree ? (r.g?.branch ?? r.label ?? w.name) : null;
    const byTab = this.panesByTab ?? new Map();
    const P = 8; // Space row padding.
    // The space's line runs under its avatar (P+9); a worktree's under its branch mark (P+33).
    const outer = tree && !r.last ? [{ x: P + 9 }] : [];
    const own = tree ? P + 33 : P + 9;
    const pad = tree ? P + 47 : P + 27;
    const H = 24;
    let index = offset;
    const line = (id, left, lines, p, name, more, status, on, go, menu, fold = null) => {
      if (this.options.sidebar_actions !== false) this.visibleRows.set(id, { space: w.id, ...menu });
      const regenerating = this.regenerating.has(p?.terminal);
      const icon = p ? programIcon(p, t) : svg("mods/workspace-chrome/square.svg").size(12).flex_none().text_color(t.dim);
      if (on) this.activeAt = index;
      index++;
      const el = h_flex()
        .relative()
        .id(id)
        .pl(flat ? P + PROJECT_CHILD_INDENT : left)
        .pr(8)
        .h(24)
        .flex_none()
        .gap(flat ? 9 : 7)
        .items_center()
        .rounded(6)
        .text_size(12.5)
        .cursor_pointer()
        .when(on, (el) => el.bg(t.raised))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_mouse_down("left", (e, cx) => this.selectOnPress(id, e, cx))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (this.selectionPress === id) return;
          this.clearSelection(id, cx);
          go();
        })
        .on_mouse_down("right", (e, cx) => {
          if (this.selectionMenu(id, e, cx) || this.options.sidebar_actions === false) return;
          cx.stop_propagation();
          const target = menu.pane ? { pane: menu.pane } : menu;
          openOverlay({ mod: "project-menu", kind: "popup", width: 200, height: 180, props: { ...target, terminal: p?.terminal } });
        })
        .when(!flat, (el) => el.children(guides(lines, H, t)))
        .child(flat ? h_flex().w(18).flex_none().justify_center().child(icon) : icon)
        .child(div().flex_shrink(flat ? 1 : 0).max_w(130).truncate().text_color(on ? t.foreground : t.muted).child(name))
        .when(regenerating, (el) => el.child(div().flex_none().loop("opacity", { from: 1, to: 0.55, period: 900 })
          .child(svg("mods/project-spaces/title-pending.svg").size(14).text_color(t.working))))
        .when(Boolean(more), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim)
          .child(regenerating ? more : `· ${more}`)))
        .when(!more, (el) => el.child(div().flex_1()))
        .when(status === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
        .when(status === "blocked" || status === "done", (el) => el.child(div().flex_none().text_color(tone(t, status)).child(glyph(status))))
        .when(Boolean(worktreeLabel), (el) => el.child(div().flex_none().max_w(90).truncate().text_size(10.5).text_color(t.dim)
          .tooltip(worktreeLabel)
          .on_mouse_down("right", (e, cx) => {
            if (this.selectionMenu(id, e, cx)) return;
            cx.stop_propagation();
            this.menu(r);
          })
          .child(worktreeLabel)))
        .when(Boolean(fold), (el) => el.child(fold));
      return this.projectDropArea(this.selectionStyle(el, id, t), r, id);
    };
    return w.tabs.flatMap((tab, n) => {
      const mine = byTab.get(tab.id) ?? [];
      const lead = mine.find((p) => p.focused) ?? mine[0];
      const shown = w.active && tab.active;
      const status = this.blockedTabs.has(tab.id) ? "blocked" : tab.status;
      const end = n === w.tabs.length - 1;
      const tabLines = [...outer, { x: own, tick: pad - own - 4, end }];
      const goTab = () => (lead ? run("pane.focus", { pane: lead.pane }) : run("tab.select", { id: tab.id }));
      if (mine.length <= 1) {
        const { name, more } = lead ? paneText(lead, checkout) : { name: tab.name, more: null };
        const title = lead?.program?.agent && this.agentTitles.get(lead.terminal);
        const detail = tab.named && lead?.program?.key !== "opencode" ? name : more;
        return [line(`tab-${tab.id}`, pad, tabLines, lead, tab.named ? tab.name : name, title || detail, status, shown, goTab, { tab: tab.id })];
      }
      const tabKey = `tab-${tab.id}`;
      const open = flat || !this.spaceFolded.has(tabKey);
      return [
        ...(!flat ? [line(tabKey, pad, tabLines, null, tab.named ? tab.name : `Tab ${tab.index}`, `${mine.length} panes`,
          open ? status : null, shown && !open, goTab, { tab: tab.id }, this.foldButton(tabKey, open, status, t))] : []),
        ...(open ? mine.map((p, k) => {
          const { name, more } = paneText(p, checkout);
          const lines = [...outer, ...(end ? [] : [{ x: own }]), { x: pad + 6, tick: 10, end: k === mine.length - 1 }];
          const paneStatus = this.blocked.has(p.terminal) ? "blocked" : p.status;
          const title = p.program?.agent && this.agentTitles.get(p.terminal);
          return line(`pane-${p.pane}`, pad + 20, lines, p, name, title || more, paneStatus, shown && p.focused,
            () => run("pane.focus", { pane: p.pane }), { tab: tab.id, pane: p.pane });
        }) : []),
      ];
    });
  }

  compact(row, t) {
    const { w, i, project } = row;
    const el = h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_mouse_down("left", (e, cx) => this.selectOnPress(w.id, e, cx))
      .on_click((_e, cx) => {
        if (this.selectionPress === w.id) return;
        this.clearSelection(w.id, cx);
        if (project && !row.selection) this.openMain(project);
        else run("space.select", { id: row.selection ?? w.id });
      })
      .on_mouse_down("right", (e, cx) => { if (!this.selectionMenu(w.id, e, cx)) this.menu(row); })
      .when(project, (el) => el.tooltip(`Open ${w.name}`).child(div().text_color(t.muted).child(spaceAvatar(w.name))))
      .when(!project, (el) => el.child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
        .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
    return railCell(this.selectionStyle(el, w.id, t));
  }

  async saveView(view) {
    const file = `${appHome()}/settings.json`;
    const name = shared("layout");
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const raw = await readTextFile(file);
        const settings = JSON.parse(raw ?? "{}");
        const previous = settings.layouts?.[name];
        // Carry over the old toggle when the new picker has no saved value.
        const value = view ?? (previous?.spaces_view === undefined && previous?.spaces_tree === false ? "list" : undefined);
        if (value === undefined || previous?.spaces_view === value) return;
        if ([settings, settings.layouts ?? {}, previous ?? {}].some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry))) {
          throw new Error("Invalid layout settings");
        }
        settings.layouts = { ...settings.layouts, [name]: { ...previous, spaces_view: value } };
        await writeTextFile(file, JSON.stringify(settings, null, 2) + "\n", raw);
        return;
      } catch (error) {
        if (view && attempt === 2) notify({ title: "Couldn’t save Spaces view", body: String(error), level: "error" });
      }
    }
  }

  viewPicker(t) {
    const choices = layout().options.spaces_view.choices;
    const selected = choices.findIndex(({ value }) => value === this.view);
    const show = (open, cx) => {
      this.viewOpen = open;
      if (open) this.viewHighlight = Math.max(0, selected);
      cx.notify();
    };
    const choose = (index, cx) => {
      if (!this.viewOpen) return;
      show(false, cx);
      this.saveView(choices[index].value);
    };
    const trigger = Button.new("spaces-view-trigger").h(26).px(6).gap(4).items_center().rounded(6)
      .accessibility_label("Spaces view")
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .child(choices[selected]?.label ?? "Tree")
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(11));
    const list = v_flex().id("spaces-view-list").role("list_box").track_focus(this.viewList)
      .w(108).p(4).bg(t.popover).rounded(6).border_1().border_color(t.border).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "enter" || e.key === "space") {
          cx.stop_propagation();
          choose(this.viewHighlight, cx);
          return;
        }
        const step = e.key === "down" ? 1 : e.key === "up" ? -1 : 0;
        if (!step) return;
        this.viewHighlight = (this.viewHighlight + step + choices.length) % choices.length;
        cx.stop_propagation();
        cx.notify();
      })
      .children(choices.map(({ value, label }, index) =>
        h_flex().id(`spaces-view-${value}`).role("list_box_option").aria_selected(this.view === value)
          .h(26).px(7).items_center().justify_between().rounded(4).cursor_pointer().hover((s) => s.bg(t.hover))
          .when(index === this.viewHighlight, (el) => el.bg(t.selected).aria_active_descendant())
          .on_click((_e, cx) => choose(index, cx))
          .child(label)
          .when(this.view === value, (el) => el.child("✓"))));
    return Popover.new("spaces-view").anchor("top_right")
      .open(this.viewOpen).on_open_change(show).track_focus(this.viewList)
      .trigger(trigger).content(list);
  }

  render() {
    if (this.iconMenu) return this.iconMenu.render();
    if (this.iconPicker) return this.iconPicker.render();
    this.options = layoutOptions();
    this.view = spacesView(this.options);
    const t = theme();
    const collapsed = narrow();
    if (collapsed || this.view === "default") this.projectDrag = null;
    const palette = SPACE_COLORS;
    const sp = spaces();
    const ps = panes();
    const projects = shared("flocksmith.projects") ?? {};
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      const g = this.git[where(p, ps)];
      const previous = g ? (!g.linked && projects[g.repo]) : Object.values(projects)
        .find((saved) => saved.machine === p.machine && saved.folder === p.folder);
      kept[p.id] = previous?.color ?? palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    this.panesByTab = new Map();
    const all = terminals();
    this.blocked = blockedTerminals(all);
    this.regenerating = new Set(shared(REGENERATING) ?? []);
    this.agentTitles = new Map(this.options.sidebar_actions === false ? []
      : all.map((terminal) => [terminal.address, terminal.labels?.["nested-trees.title"]]));
    this.blockedTabs = new Set();
    if (!collapsed) {
      for (const pane of ps) {
        if (!this.panesByTab.has(pane.tab)) this.panesByTab.set(pane.tab, []);
        this.panesByTab.get(pane.tab).push(pane);
        if (this.blocked.has(pane.terminal)) this.blockedTabs.add(pane.tab);
      }
    }
    this.visibleRows = new Map();
    const list = this.grouped(this.ordered(sp, ps, kept, projects, collapsed), t, collapsed);
    for (const id of this.selectedRows) if (!this.visibleRows.has(id)) this.selectedRows.delete(id);
    if (!this.visibleRows.has(this.selectionAnchor)) this.selectionAnchor = null;
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (this.focusMoved || active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child("Spaces"))
        .child(h_flex().items_center().gap(2)
          .when(!collapsed && layout()?.options?.spaces_view, (el) => el.child(this.viewPicker(t)))
          .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14)))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .on_window_mouse_move((e, cx) => {
          const drag = this.projectDrag;
          if (!drag) return;
          if (e.pressed_button !== "left") {
            this.projectDrag = null;
          } else if (!drag.moved && Math.hypot(e.position.x - drag.start.x, e.position.y - drag.start.y) >= 4) {
            drag.moved = true;
          } else return;
          cx.notify();
        })
        .on_window_mouse_up("left", (_e, cx) => {
          const drag = this.projectDrag;
          if (!drag) return;
          // Window observers run before the row can handle its drop.
          cx.timer.after(0, (cx) => {
            if (this.projectDrag !== drag) return;
            this.projectDrag = null;
            cx.notify();
          });
        })
        .children(list));
  }
}
