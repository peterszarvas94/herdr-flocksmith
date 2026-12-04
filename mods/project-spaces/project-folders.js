import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { closeOverlay, setShared, shared, theme } from "herdr";

const KEY = "project-spaces.folders";
export const projectFolders = () => shared(KEY) ?? [];
export const folderRowId = (id) => `project-folder-${id}`;

export function moveProject(repo, destination) {
  const folders = projectFolders();
  const target = folders.find(({ id }) => id === destination);
  if (destination && (!target || target.machine !== JSON.parse(repo)[0])) return false;
  if (target?.repos.includes(repo)) return false;
  setShared(KEY, folders.map((folder) => folder === target
    ? { ...folder, repos: [...folder.repos, repo] }
    : { ...folder, repos: folder.repos.filter((id) => id !== repo) }));
  return true;
}

export function removeProjectFolder(id) {
  setShared(KEY, projectFolders().filter((folder) => folder.id !== id));
}

export class ProjectFolderEditor {
  constructor(options, cx) {
    this.options = options;
    const folder = projectFolders().find(({ id }) => id === options.folderId);
    this.input = InputState.new({ value: folder?.name ?? "", placeholder: "Folder name" });
    this.input.on("change", (_event, cx) => cx.notify());
    this.input.on("submit", () => this.save());
    this.handle = cx.focus_handle();
    this.input.focus();
    cx.timer.after(100, () => this.input.focus());
  }

  save() {
    const name = this.input.value().trim();
    if (!name) return;
    const { folderId, machine, overlay } = this.options;
    const folders = projectFolders();
    setShared(KEY, folderId
      ? folders.map((folder) => folder.id === folderId ? { ...folder, name } : folder)
      : [...folders, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name, machine, repos: [] }]);
    closeOverlay(overlay);
  }

  render() {
    const t = theme();
    const editing = Boolean(this.options.folderId);
    const enabled = Boolean(this.input.value().trim());
    const cancel = () => closeOverlay(this.options.overlay);
    const button = (id, label) => h_flex().id(id).h(32).px(14).items_center().rounded(8).cursor_pointer().hover((s) => s.bg(t.hover)).child(label);
    return v_flex().id("edit-project-folder").track_focus(this.handle).p(16).gap(12).bg(t.popover).text_color(t.foreground)
      .on_key_down((e) => { if (e.key === "escape") cancel(); })
      .child(div().text_size(15).font_semibold().child(editing ? "Rename folder" : "New folder"))
      .child(Input.new(this.input).h(32).px(10).border_1().border_color(t.accent).rounded(6).bg(t.background))
      .child(h_flex().justify_end().gap(6)
        .child(button("folder-cancel", "Cancel").on_click(cancel))
        .child(button("folder-save", editing ? "Save" : "Create")
          .when(enabled, (el) => el.bg(t.raised).on_click(() => this.save()))
          .when(!enabled, (el) => el.opacity(0.5))));
  }
}
