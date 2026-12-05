import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { closeOverlay, hc, keys, layoutOptions, openOverlay, panes, props, run, shared, terminals, theme } from "herdr";
import { PromptWorktree } from "./prompt-worktree.js";
import { bindPromptPaste, promptInput } from "./prompt-input.js";

function worktree(space, action) {
  openOverlay({
    mod: "worktree",
    kind: "dialog",
    width: action === "open" ? 560 : 440,
    height: action === "open" ? 480 : 260,
    props: { space, action },
  });
}

function promptWorktree(source) {
  openOverlay({
    mod: "project-menu", kind: "dialog", width: 520, props: { promptWorktree: true, ...source },
  });
}

function selectionItems(selection, confirm) {
  const targets = selection.filter((row) => row.project ? row.spaceIds.length : row.space);
  if (!targets.length) return [];

  const name = `project-spaces.close-selection:${JSON.stringify(targets)}`;
  const close = { label: "Close", icon: "x" };
  if (!confirm) return [{ ...close, command: name }];
  return [{ ...close, confirm: {
    title: `Close ${targets.length === 1 ? "selected item" : `${targets.length} selected items`}?`,
    detail: "This ends any terminals in the selected rows.",
    command: { name },
  } }];
}

function items(p) {
  const options = layoutOptions();
  const custom = options.sidebar_actions !== false;
  const confirmed = options.confirm_sidebar_close === false;
  if (p.selection) return selectionItems(p.selection, !confirmed);
  if (p.tab || p.pane || p.terminal) {
    if (!custom) return [];
    const terminal = p.terminal && terminals().find((t) => t.address === p.terminal);
    const pane = p.pane || (p.terminal && !p.tab && panes().find((pane) => pane.terminal === p.terminal)?.pane);
    const close = p.tab ? { command: "tab.close", args: { id: p.tab, confirmed } }
      : pane ? { command: "pane.close", args: { pane } }
      : { command: "terminal.kill", args: { terminal: p.terminal } };
    const canTitle = terminal?.program?.agent;
    return [
      ...(canTitle ? [{ label: "Rename", icon: "square-pen", apply: () => openOverlay({
        mod: "project-menu", kind: "dialog", width: 380, props: { rename: p.terminal },
      }) },
      { label: "Regenerate title", icon: "file-text", command: `project-spaces.regenerate:${p.terminal}` }] : []),
      { label: "Close", icon: "x", ...close, separator: canTitle },
    ];
  }
  if (p.project) {
    const { repo, name, named, folder, machine } = p.project;
    const { main, spaceIds } = p;
    const remove = `project-spaces.remove:${JSON.stringify([repo, spaceIds])}`;
    return [
      ...(main ? [{ label: "Rename project", icon: "square-pen", command: "space.rename", args: { id: main } }] : []),
      main ? { label: "New tab", icon: "plus", command: "tab.new", args: { space: main, folder } }
        : { label: "Open main worktree", icon: "plus", apply: () => run("space.new", { name: named ? name : "", folder, machine: machine ?? "" }) },
      ...(main ? [
        { label: "New worktree", icon: "git-branch", apply: () => worktree(main, "new") },
        { label: "Open worktree", icon: "git-branch", apply: () => worktree(main, "open") },
      ] : []),
      ...(custom ? [{ label: "New worktree from prompt…", icon: "git-branch", apply: () => promptWorktree({ space: main, folder, machine }) },
        { label: "Copy folder path", icon: "folder", apply: (cx) => cx.write_to_clipboard(folder) }] : []),
      { label: "Remove from sidebar", icon: "x", separator: true, apply: () => {
        if (!spaceIds.length) return run(remove);
        openOverlay({
          mod: "confirm", kind: "dialog", width: 420, height: 150,
          props: {
            title: "Remove project from sidebar?",
            detail: `This closes all open spaces in ${name} and ends their terminals.`,
            command: { name: remove },
          },
        });
      } },
    ];
  }
  if (p.worktreeFolder) {
    return [
      { label: "Copy folder path", icon: "folder", apply: (cx) => cx.write_to_clipboard(p.worktreeFolder) },
      ...(p.branch ? [{ label: "Copy worktree branch", icon: "git-branch", apply: (cx) => cx.write_to_clipboard(p.branch) }] : []),
      { label: "Close", icon: "x", command: "space.close", args: { id: p.space, confirmed }, separator: true },
    ];
  }
  if (!p.space) return [];
  const { space, git, folder, renameLabel = "Rename" } = p;
  return [
    ...(renameLabel ? [{ label: renameLabel, icon: "square-pen", command: "space.rename", args: { id: space } }] : []),
    { label: "New tab", icon: "plus", command: "tab.new", args: folder ? { space, folder } : { space } },
    ...(git ? [
      { label: "New worktree", icon: "git-branch", apply: () => worktree(space, "new") },
      ...(custom ? [{ label: "New worktree from prompt…", icon: "git-branch", apply: () => promptWorktree({ space, folder }) }] : []),
      { label: "Open worktree", icon: "git-branch", apply: () => worktree(space, "open") },
    ] : []),
    ...(custom && folder ? [{ label: "Copy folder path", icon: "folder", apply: (cx) => cx.write_to_clipboard(folder) }] : []),
    { label: "Close", icon: "x", command: "space.close", args: { id: space, confirmed }, separator: true },
  ];
}

export default class ProjectMenu extends View {
  init(_props, cx) {
    const options = props() ?? {};
    if (options.promptWorktree || options.rename) bindPromptPaste(cx);
    if (options.promptWorktree) {
      this.promptWorktree = new PromptWorktree(options, cx);
      return;
    }
    const { rename } = options;
    if (rename) {
      const terminal = terminals().find((t) => t.address === rename);
      const value = terminal?.labels?.["nested-trees.title"] || terminal?.title?.replace(/^OC \| /, "") || "";
      this.input = InputState.new({ value, placeholder: "Title" });
      this.input.set_selected_range({ start: 0, end: value.length });
      this.input.on("change", (_e, cx) => cx.notify());
      this.input.on("submit", (_e, cx) => this.saveTitle(cx));
      this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
      this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
      this.input.focus();
      // The context menu gives up focus after the dialog is opened.
      cx.timer.after(600, () => this.input.focus());
      return;
    }
    this.selected = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(item, cx) {
    if (!item) return;
    if (item.confirm) {
      closeOverlay(props().overlay);
      openOverlay({ mod: "confirm", kind: "dialog", width: 420, height: 150, props: item.confirm });
    } else if (item.command) {
      closeOverlay(props().overlay);
      run(item.command, item.args);
    } else {
      // Capture the overlay before an action opens another one.
      const { overlay } = props();
      item.apply(cx);
      closeOverlay(overlay);
    }
  }

  saveTitle(cx) {
    const title = this.input.value().trim();
    if (!title || this.savingTitle) return;
    const { rename, overlay } = props();
    if (shared("nested-trees.regenerating")?.includes(rename)) {
      this.titleError = "Wait for regeneration to finish.";
      cx.notify();
      return;
    }
    this.savingTitle = true;
    this.titleError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const result = await hc(["label", rename, `nested-trees.title=${title}`]);
        if (result.code !== 0) throw new Error();
        closeOverlay(overlay);
      } catch {
        this.titleError = "Couldn’t save the title.";
        this.savingTitle = false;
        cx.notify();
      }
    });
  }

  renameDialog(t) {
    const canSave = Boolean(this.input.value().trim()) && !this.savingTitle;
    const button = (id, label, primary) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().child(label);
    return v_flex().w_full().p(18).gap(12).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child("Rename title"))
      .child(promptInput(this.input, t, this.inputFocused ? t.accent : t.input, this.savingTitle))
      .when(Boolean(this.titleError), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.titleError)))
      .child(h_flex().gap(8).justify_end()
        .child(button("rename-cancel", "Cancel", false).cursor_pointer().hover((s) => s.opacity(0.88))
          .on_click(() => closeOverlay(props().overlay)))
        .child(button("rename-save", this.savingTitle ? "Saving…" : "Save", true)
          .when(!canSave, (el) => el.opacity(0.5))
          .when(canSave, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88))
            .on_click((_e, cx) => this.saveTitle(cx)))));
  }

  render() {
    const t = theme();
    if (this.promptWorktree) return this.promptWorktree.render(t);
    if (this.input) return this.renameDialog(t);
    const list = items(props() ?? {});
    const shortcuts = keys();
    return v_flex().id("project-menu").track_focus(this.handle)
      .w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return closeOverlay(props().overlay);
        if (!list.length) return;
        if (e.key === "down") this.selected = (this.selected + 1) % list.length;
        else if (e.key === "up") this.selected = (this.selected + list.length - 1) % list.length;
        else if (e.key === "enter") return this.choose(list[this.selected], cx);
        else return;
        cx.notify();
      })
      .children(list.map((item, index) => v_flex()
        .when(item.separator, (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
        .child(h_flex().id(`project-menu-${index}`).h(31).px(8).gap(9).rounded(7).items_center()
          .text_color(t.foreground)
          .when(index === this.selected, (el) => el.bg(t.selected))
          .hover((el) => el.bg(t.hover))
          .on_click((_e, cx) => this.choose(item, cx))
          .child(svg(`mods/workspace-chrome/${item.icon}.svg`).size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().child(item.label))
          .child(div().text_size(11).text_color(t.dim).child(
            shortcuts.find((binding) => binding.section === "global" && binding.action === item.command)?.keys ?? "",
          )))));
  }
}
