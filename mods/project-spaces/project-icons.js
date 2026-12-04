import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar } from "gpui-base";
import { appHome, closeOverlay, exec, openOverlay, pickFiles, setShared, shared, theme } from "herdr";
import { removeProjectFolder } from "./project-folders.js";

const KEY = "project-spaces.icons";
const DIRECTORY = "data/project-spaces/icons";
const FORMATS = { png: "png", ico: "ico", jpg: "jpeg", jpeg: "jpeg", webp: "webp", gif: "gif", svg: "svg" };
const asset = /^data\/project-spaces\/icons\/icon-[A-Za-z0-9]+\/icon\.png$/;

export function projectIcon(project) {
  const path = shared(KEY)?.[project];
  return typeof path === "string" && asset.test(path) ? path : null;
}

// Herdr's six avatar colors, in the order it hands them out (spaces, picker).
const PALETTE = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const PALETTE_NAMES = { ansi6: "Teal", ansi3: "Orange", ansi4: "Blue", ansi5: "Purple", ansi2: "Green", ansi1: "Pink" };

// A tile behind the icon, for icons with a transparent background: none, white,
// near-black, one of the six avatar colors, or ("color", from earlier builds)
// the space's own avatar color.
const BG_KEY = "project-spaces.icon-backgrounds";
const GROUP_COLOR_KEY = "project-spaces.group-colors";
const BACKGROUNDS = { none: "None", light: "Light", dark: "Dark", ...PALETTE_NAMES };

export function iconBackground(project) {
  const value = shared(BG_KEY)?.[project];
  return Object.hasOwn(BACKGROUNDS, value) || value === "color" ? value : "none";
}

function setBackground(project, value) {
  const all = { ...shared(BG_KEY) };
  if (value === "none") delete all[project];
  else all[project] = value;
  setShared(BG_KEY, all);
}

const backgroundColor = (value, fill) => ({ light: "#ffffff", dark: "#18181b", color: fill, ...PALETTE })[value] ?? null;

// Letter avatars are stored separately from custom icon backgrounds.
export function avatarColor({ space, project, grouped, projectGroup }) {
  if (projectGroup) return shared(GROUP_COLOR_KEY)?.[project] ?? "ansi6";
  if (grouped) return shared("flocksmith.projects")?.[project]?.color ?? "ansi6";
  return shared("space.colors")?.[space] ?? "ansi6";
}

function setAvatarColor({ space, project, grouped, projectGroup }, value) {
  if (projectGroup) {
    setShared(GROUP_COLOR_KEY, { ...shared(GROUP_COLOR_KEY), [project]: value });
    return;
  }
  if (grouped) {
    const projects = shared("flocksmith.projects") ?? {};
    if (projects[project]) setShared("flocksmith.projects", { ...projects, [project]: { ...projects[project], color: value } });
    return;
  }
  setShared("space.colors", { ...shared("space.colors"), [space]: value });
}

// Right-click menu on a project avatar: change or remove its icon, and pick the
// icon's background (or, without an icon, the avatar's color). Built like
// Herdr's own menu mod.
export class ProjectIconMenu {
  constructor(options, cx) {
    this.options = options;
    this.at = -1;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  items() {
    const icon = projectIcon(this.options.project);
    const { folderId, overlay } = this.options;
    return [
      ...(folderId ? [["Rename folder…", "square-pen", () => {
        closeOverlay(overlay);
        openOverlay({ mod: "project-spaces", kind: "dialog", width: 360, props: { projectFolderEditor: true, folderId } });
      }]] : []),
      ...(!this.options.hideIcons ? [["Change icon…", "square-pen", () => {
        closeOverlay(this.options.overlay);
        const { overlay, projectIconMenu, ...rest } = this.options;
        openOverlay({ mod: "project-spaces", kind: "dialog", width: 560, height: 480, props: { ...rest, projectIconPicker: true } });
      }]] : []),
      ...(icon && !this.options.hideIcons ? [["Remove icon", "x", () => { setIcon(this.options.project, null); closeOverlay(this.options.overlay); }]] : []),
      ...(folderId ? [["Delete folder", "x", () => {
        removeProjectFolder(folderId);
        setIcon(this.options.project, null);
        const colors = { ...shared(GROUP_COLOR_KEY) };
        delete colors[this.options.project];
        setShared(GROUP_COLOR_KEY, colors);
        closeOverlay(overlay);
      }]] : []),
    ];
  }

  render() {
    const t = theme();
    const { project, label } = this.options;
    const icon = projectIcon(project);
    const list = this.items();
    const choices = this.options.hideIcons ? [] : Object.keys(icon ? BACKGROUNDS : PALETTE);
    const selected = icon ? iconBackground(project) : avatarColor(this.options);
    const swatch = (value) => {
      const on = selected === value;
      const color = backgroundColor(value, this.options.fill);
      return div().id(`swatch-${value}`).size(18).flex_none().rounded(5).cursor_pointer()
        .tooltip(BACKGROUNDS[value] ?? PALETTE_NAMES[value])
        .border(on ? 2 : 1).border_color(on ? t.accent : t.input)
        .when(Boolean(color), (el) => el.bg(color))
        .on_click((_event, cx) => {
          if (icon) setBackground(project, value);
          else setAvatarColor(this.options, value);
          cx.notify();
        });
    };
    return v_flex()
      .id("project-icon-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((event, cx) => {
        if (event.key === "down") this.at = (this.at + 1) % list.length;
        else if (event.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (event.key === "enter" && list[this.at]) list[this.at][2]();
        else if (event.key === "escape") closeOverlay(this.options.overlay);
        else return;
        cx.notify();
      })
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).truncate().child(label))
      .children(list.map(([name, glyph, action], i) => h_flex()
        .id(`pim-${i}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .when(i === this.at, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_click(() => action())
        .child(svg(`mods/workspace-chrome/${glyph}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(name))))
      .when(choices.length > 0, (el) => el
        .child(div().mx(7).my(4).h(1).bg(t.border))
        .child(div().px(8).pt(2).pb(6).text_size(11).text_color(t.dim).child(icon ? "Icon background" : "Color"))
        .child(h_flex().px(8).pb(6).gap(6).flex_wrap().children(choices.map(swatch))));
  }
}

// The icon as an avatar `size` px square; with a background it sits inset on it.
export function iconTile(path, background, fill, size) {
  const color = backgroundColor(background, fill);
  const inner = color ? Math.round(size * 0.78) : size;
  return h_flex().size(size).flex_none().rounded(Math.round(size * 5 / 18)).overflow_hidden()
    .items_center().justify_center()
    .when(Boolean(color), (el) => el.bg(color))
    .child(image(path).w(inner).h(inner));
}

async function setIcon(project, path) {
  const previous = projectIcon(project);
  const icons = { ...shared(KEY) };
  if (path) icons[project] = path;
  else delete icons[project];
  setShared(KEY, icons);
  if (!path) setBackground(project, "none");
  if (!previous) return;
  const file = `${appHome()}/${previous}`;
  try {
    await exec("sh", ["-c", 'rm -f -- "$1" && rmdir -- "${1%/*}"', "project-icon", file]);
  } catch {
    // A missing old asset doesn't affect the new icon.
  }
}

// Use stdin and an explicit raster decoder so filenames cannot act as
// ImageMagick options, URLs or format expressions.
const THUMBNAIL = `
set -eu
command -v magick >/dev/null 2>&1 || exit 3
[ -f "$1" ] && [ "$(wc -c < "$1")" -le 10485760 ] || exit 4
tmp=$(mktemp)
trap 'rm -f -- "$tmp"' EXIT
# SVG goes through librsvg first, which loads no remote resources.
t=$2
if [ "$t" = svg ]; then
  command -v rsvg-convert >/dev/null 2>&1 || exit 5
  conv="rsvg-convert --width 96 --height 96 --keep-aspect-ratio"; t=png
else
  conv=cat
fi
$conv < "$1" | magick -limit memory 32MiB -limit map 64MiB -limit disk 128MiB -limit thread 2 \\
  "$t:-[0]" -auto-orient -thumbnail 96x96 -background none -gravity center -extent 96x96 \\
  -strip "PNG32:$tmp"
base64 < "$tmp"`;

const STORE = `
set -eu
mkdir -p -- "$1"
dir=$(mktemp -d "$1/icon-XXXXXXXX")
if ! printf '%s' "$2" | base64 -d > "$dir/icon.png"; then
  rm -f -- "$dir/icon.png"
  rmdir -- "$dir"
  exit 1
fi
printf '%s' "\${dir##*/}"`;

async function importIcon(project, path, on) {
  const ext = path.split(".").pop().toLowerCase();
  if (!Object.hasOwn(FORMATS, ext)) throw new Error("Choose a PNG, SVG, ICO, JPEG, WebP, or GIF.");
  const result = await exec("sh", ["-c", THUMBNAIL, "project-icon", path, FORMATS[ext]], { on, timeout: 10000 });
  if (result.code === 3) throw new Error("ImageMagick is required where the image is stored.");
  if (result.code === 5) throw new Error("rsvg-convert is required for SVG icons.");
  if (result.code === 4) throw new Error("Choose an existing image smaller than 10 MB.");
  const data = result.stdout.replace(/\s/g, "");
  if (result.code !== 0 || data.length > 64000 || !/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    throw new Error("Couldn’t open that image.");
  }
  const saved = await exec("sh", ["-c", STORE, "project-icon", `${appHome()}/${DIRECTORY}`, data], { timeout: 5000 });
  if (saved.code !== 0 || !/^icon-[A-Za-z0-9]+$/.test(saved.stdout)) throw new Error("Couldn’t save the icon.");
  await setIcon(project, `${DIRECTORY}/${saved.stdout}/icon.png`);
}

// Previews: a batch of the repository's images, thumbnailed where the repository
// lives and printed as "path<TAB>base64" lines. Unreadable files are skipped.
const PREVIEWS = `
set -u
command -v magick >/dev/null 2>&1 || exit 3
for f do
  [ -f "$f" ] && [ "$(wc -c < "$f")" -le 10485760 ] || continue
  case $(printf '%s' "\${f##*.}" | tr 'A-Z' 'a-z') in
    png) t=png ;; ico) t=ico ;; jpg|jpeg) t=jpeg ;; webp) t=webp ;; gif) t=gif ;; svg) t=svg ;; *) continue ;;
  esac
  # SVG goes through librsvg first, which loads no remote resources.
  conv=cat
  if [ "$t" = svg ]; then conv="rsvg-convert --width 96 --height 96 --keep-aspect-ratio"; t=png; fi
  b=$($conv < "$f" 2>/dev/null | magick -limit memory 32MiB -limit map 64MiB -limit disk 128MiB -limit thread 2 \\
    "$t:-[0]" -auto-orient -thumbnail 96x96 -background none -gravity center -extent 96x96 \\
    -strip PNG32:- 2>/dev/null | base64 | tr -d '\\n')
  [ -n "$b" ] && printf '%s\\t%s\\n' "$f" "$b"
done
exit 0`;

// Writes previews into this picker's folder (made on the first batch) as <n>.png,
// and clears folders left by pickers that closed some time ago.
const STORE_PREVIEWS = `
set -eu
mkdir -p -- "$1"
if [ -z "$2" ]; then
  find "$1" -mindepth 1 -maxdepth 1 -type d -name 'p-*' -mmin +30 -exec rm -rf -- {} + 2>/dev/null || true
  dir=$(mktemp -d "$1/p-XXXXXXXX")
else
  dir=$1/$2
fi
shift 2
while [ $# -ge 2 ]; do
  printf '%s' "$2" | base64 -d > "$dir/$1.png" 2>/dev/null || rm -f -- "$dir/$1.png"
  shift 2
done
printf '%s' "\${dir##*/}"`;

const USE_PREVIEW = `
set -eu
mkdir -p -- "$1"
dir=$(mktemp -d "$1/icon-XXXXXXXX")
cp -- "$2" "$dir/icon.png"
printf '%s' "\${dir##*/}"`;

// A folder on the project's machine: its absolute path, then "d<TAB>name" for
// subfolders and "f<TAB>name" for images. Hidden entries are left out.
const LIST = `
set -u
d=$1
case $d in "~") d=$HOME ;; "~/"*) d=$HOME/\${d#"~/"} ;; esac
cd -- "$d" 2>/dev/null || exit 2
printf '%s\\n' "$PWD"
n=0
for e in *; do
  [ -e "$e" ] || continue
  case $e in *"$(printf '\\t')"*) continue ;; esac
  if [ -d "$e" ]; then printf 'd\\t%s\\n' "$e"
  else
    case $(printf '%s' "\${e##*.}" | tr 'A-Z' 'a-z') in
      png|ico|jpg|jpeg|webp|gif|svg) printf 'f\\t%s\\n' "$e" ;;
    esac
  fi
  n=$((n + 1)); [ "$n" -ge 2000 ] && break
done
exit 0`;

// Every image under a folder: its absolute path, then paths relative to it. In a
// git repository, git's list (so ignored files such as node_modules stay out);
// elsewhere, find, skipping node_modules and hidden folders.
const FIND = `
set -u
d=$1
case $d in "~") d=$HOME ;; "~/"*) d=$HOME/\${d#"~/"} ;; esac
cd -- "$d" 2>/dev/null || exit 2
printf '%s\\n' "$PWD"
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git -c core.quotePath=false ls-files --cached --others --exclude-standard -- \\
    ':(icase,glob)**/*.png' ':(icase,glob)**/*.ico' ':(icase,glob)**/*.jpg' ':(icase,glob)**/*.jpeg' \\
    ':(icase,glob)**/*.webp' ':(icase,glob)**/*.gif' ':(icase,glob)**/*.svg' 2>/dev/null
else
  find . -mindepth 1 \\( -name node_modules -o -name '.*' \\) -prune -o -type f \\( -iname '*.png' -o -iname '*.ico' \\
    -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.webp' -o -iname '*.gif' -o -iname '*.svg' \\) -print 2>/dev/null | sed 's|^\\./||'
fi | head -n 5000
exit 0`;

const PREVIEW_DIRECTORY = "data/project-spaces/previews";
const LIMIT = 200;
const BATCH = 24;
const COLUMNS = 5;
const PNG = /^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/;
const isPath = (query) => query.startsWith("/") || query.startsWith("~");
const dirOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

export class ProjectIconPicker {
  constructor(options, cx) {
    this.options = options;
    this.loading = Boolean(options.root);
    this.images = [];
    this.browse = null;
    this.next = 0; // the next preview file's number
    this.seq = 0;
    this.at = 0;
    this.view = localStorage.getItem("icon-view") === "tree" ? "tree" : "grid";
    this.input = InputState.new({ placeholder: "Filter, or type ~/ or / to browse" });
    this.input.on("change", (_event, cx) => { this.at = 0; this.query(cx); cx.notify(); });
    this.input.on("submit", (_event, cx) => this.use(this.shown()[this.at], cx));
    this.inputFocused = true;
    this.input.on("focus", (_event, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_event, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!options.root) {
      // Not a repository: start in the space's folder.
      this.open(`${(options.folder || "~").replace(/\/+$/, "")}/`, cx);
      this.input.focus();
      return;
    }
    cx.spawn(async (cx) => {
      try {
        const patterns = Object.keys(FORMATS).map((suffix) => `:(icase,glob)**/*.${suffix}`);
        const result = await exec("git", ["ls-files", "-z", "--deduplicate", "--cached", "--others", "--exclude-standard", "--", ...patterns],
          { cwd: options.root, on: options.machine, timeout: 5000 });
        if (result.code !== 0) throw new Error();
        const logo = (path) => /(?:icon|logo|favicon|avatar)/i.test(path.split("/").pop());
        const paths = [...new Set(result.stdout.split("\0").filter((p) => p && !/[\t\n]/.test(p)))]
          .sort((a, b) => Number(logo(b)) - Number(logo(a)) || a.localeCompare(b));
        this.total = paths.length;
        this.images = paths.slice(0, LIMIT).map((path) => ({ path, name: path.split("/").pop(), index: this.next++ }));
      } catch {
        this.listError = "Couldn’t list the repository’s images.";
      }
      this.loading = false;
      this.input.focus();
      cx.notify();
      await this.renderPreviews(this.images, options.root, () => true, cx);
    });
  }

  // Batches keep each run short and let the grid fill in as previews arrive.
  // `current()` says whether the items are still shown (browsing moved on).
  async renderPreviews(items, cwd, current, cx) {
    const { machine } = this.options;
    for (let start = 0; start < items.length && current(); start += BATCH) {
      const batch = items.slice(start, start + BATCH);
      try {
        const result = await exec("sh", ["-c", PREVIEWS, "project-icon", ...batch.map((item) => item.path)],
          { cwd, on: machine, timeout: 60000 });
        if (result.code === 3) { this.previewError = "ImageMagick isn’t installed on that machine."; break; }
        const made = new Map(result.stdout.split("\n").map((line) => line.split("\t")).filter(([, data]) => data && PNG.test(data)));
        const args = batch.flatMap((item) => (made.has(item.path) ? [String(item.index), made.get(item.path)] : []));
        const saved = await exec("sh", ["-c", STORE_PREVIEWS, "project-icon", `${appHome()}/${PREVIEW_DIRECTORY}`, this.previews ?? "", ...args], { timeout: 10000 });
        if (saved.code !== 0 || !/^p-[A-Za-z0-9]+$/.test(saved.stdout)) throw new Error();
        this.previews = saved.stdout;
        batch.forEach((item) => {
          item.preview = made.has(item.path) ? `${PREVIEW_DIRECTORY}/${this.previews}/${item.index}.png` : null;
        });
      } catch {
        batch.forEach((item) => { item.preview ??= null; });
      }
      cx.notify();
    }
  }

  // A path in the filter browses that folder on the project's machine.
  query(cx) {
    const text = this.input.value().trim();
    if (!isPath(text)) { this.browse = null; return; }
    const dir = text === "~" ? "~/" : text.slice(0, text.lastIndexOf("/") + 1);
    if (dir !== this.browse?.dir) this.open(dir, cx, false);
  }

  // Lists a folder. `retype`: put the folder's path in the filter as well.
  // `recursive`: every image under it instead of its own entries.
  open(dir, cx, retype = true, recursive = false) {
    const seq = ++this.seq;
    this.browse = { dir, recursive, loading: true, folders: [], images: [] };
    this.at = 0;
    if (retype) this.input.set_value(dir);
    // Buttons and tiles take the keyboard; typing goes back to the filter.
    this.input.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      const browse = this.browse;
      try {
        const result = await exec("sh", ["-c", recursive ? FIND : LIST, "project-icon", dir], { on: this.options.machine, timeout: recursive ? 20000 : 5000 });
        if (seq !== this.seq) return;
        if (result.code === 2) throw new Error("No such folder.");
        if (result.code !== 0) throw new Error("Couldn’t open that folder.");
        const [abs, ...lines] = result.stdout.split("\n").filter(Boolean);
        browse.abs = abs;
        let names;
        if (recursive) {
          const logo = (path) => /(?:icon|logo|favicon|avatar)/i.test(path.split("/").pop());
          names = lines.filter((path) => !path.startsWith('"') && !path.includes("\t"))
            .sort((a, b) => Number(logo(b)) - Number(logo(a)) || a.localeCompare(b));
          if (!names.length) throw new Error("No images in this folder or below it.");
        } else {
          const entries = lines.map((line) => [line[0], line.slice(2)]);
          browse.folders = entries.filter(([kind]) => kind === "d").map(([, name]) => ({ kind: "folder", name, path: name }))
            .sort((a, b) => a.name.localeCompare(b.name));
          names = entries.filter(([kind]) => kind === "f").map(([, name]) => name).sort((a, b) => a.localeCompare(b));
        }
        browse.more = names.length > LIMIT;
        browse.images = names.slice(0, LIMIT).map((path) => ({ name: path.split("/").pop(), path, index: this.next++ }));
      } catch (error) {
        if (seq !== this.seq) return;
        browse.error = error.message;
      }
      browse.loading = false;
      cx.notify();
      await this.renderPreviews(browse.images, browse.abs, () => seq === this.seq, cx);
    });
  }

  shown() {
    const text = this.input.value().trim();
    if (this.browse) {
      const filter = text.slice(text.lastIndexOf("/") + 1).toLowerCase();
      const { abs, folders, images, recursive } = this.browse;
      if (recursive) {
        const found = images.filter((item) => item.preview !== null && item.path.toLowerCase().includes(filter));
        return this.view === "tree" ? found.sort((a, b) => dirOf(a.path).localeCompare(dirOf(b.path)) || a.name.localeCompare(b.name)) : found;
      }
      const up = abs && abs !== "/" ? [{ kind: "folder", name: "..", path: ".." }] : [];
      return [...up, ...folders, ...images.filter((item) => item.preview !== null)]
        .filter((item) => item.name === ".." ? !filter : item.name.toLowerCase().includes(filter));
    }
    const query = text.toLowerCase();
    const matches = this.images.filter((item) => item.preview !== null && item.path.toLowerCase().includes(query));
    // The tree groups by folder, so its order (and the keys') goes folder by folder.
    return this.view === "tree" ? [...matches].sort((a, b) => dirOf(a.path).localeCompare(dirOf(b.path)) || a.name.localeCompare(b.name)) : matches;
  }

  setView(view, cx) {
    this.view = view;
    this.at = 0;
    localStorage.setItem("icon-view", view);
    this.input.focus();
    cx.notify();
  }

  close() {
    closeOverlay(this.options.overlay);
  }

  change(action, cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (await action()) this.close();
      } catch (error) {
        this.error = error.message || "Couldn’t change the icon.";
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  use(item, cx) {
    if (!item) return;
    if (item.kind === "folder") {
      const abs = this.browse.abs;
      const target = item.name === ".." ? abs.replace(/\/[^/]+\/?$/, "") || "/" : `${abs === "/" ? "" : abs}/${item.name}`;
      return this.open(`${target.replace(/\/+$/, "")}/`, cx);
    }
    if (!item.preview) return;
    this.change(async () => {
      const saved = await exec("sh", ["-c", USE_PREVIEW, "project-icon", `${appHome()}/${DIRECTORY}`, `${appHome()}/${item.preview}`], { timeout: 5000 });
      if (saved.code !== 0 || !/^icon-[A-Za-z0-9]+$/.test(saved.stdout)) throw new Error("Couldn’t save the icon.");
      await setIcon(this.options.project, `${DIRECTORY}/${saved.stdout}/icon.png`);
      return true;
    }, cx);
  }

  chooseFile(cx) {
    this.change(async () => {
      const [path] = await pickFiles({ prompt: "Use as icon" }) ?? [];
      if (!path) return false;
      await importIcon(this.options.project, path, null);
      return true;
    }, cx);
  }

  key(event, cx) {
    if (event.key === "escape") return this.close();
    const count = this.shown().length;
    const step = (this.view === "tree" ? { up: -1, down: 1 } : { left: -1, right: 1, up: -COLUMNS, down: COLUMNS })[event.key];
    if (event.key === "enter") this.use(this.shown()[this.at], cx);
    else if (step && count) this.at = Math.min(count - 1, Math.max(0, this.at + step));
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    const t = theme();
    const { project, label, machine } = this.options;
    const items = this.shown();
    const current = projectIcon(project);
    const browse = this.browse;
    const source = browse ? browse.images : this.images;
    const pending = source.some((item) => item.preview === undefined);
    const ready = source.filter((item) => item.preview).length;
    const loading = browse ? browse.loading : this.loading;
    const error = browse ? browse.error : this.listError;
    const count = loading ? "" : pending ? `${ready}/${source.length} images` : `${source.filter((item) => item.preview).length} images`;
    const link = (id, text, action) => div().id(id).flex_none().cursor_pointer()
      .hover((el) => el.text_color(t.foreground)).on_click(action).child(text);
    const tile = (item, i) => {
      const on = i === this.at;
      const folder = item.kind === "folder";
      return v_flex().id(`icon-${item.kind ?? "image"}-${item.path}`).w(96).h(92).flex_none().gap(6).pt(10).items_center()
        .rounded(7).cursor_pointer().tooltip(item.path)
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_event, cx) => { this.at = i; this.use(item, cx); })
        .child(h_flex().size(48).items_center().justify_center()
          .child(folder ? svg("mods/workspace-chrome/folder.svg").size(30).text_color(t.muted)
            : item.preview ? image(item.preview).w(48).h(48) : div().text_color(t.dim).child("…")))
        .child(div().w(84).truncate().text_center().text_size(11).text_color(on ? t.foreground : t.muted).child(item.name));
    };
    const note = (text) => div().p(10).text_color(t.dim).child(text);
    // Tree view: a row per item with a small preview. Items under a folder heading
    // get the Spaces tree's branches: ├ for a sibling below, └ for the last.
    const H = 28;
    const branch = (x, end) => [
      div().absolute().left(x).top(0).w(1.5).h(end ? H / 2 + 1 : H).bg(t.input),
      div().absolute().left(x).top(H / 2).w(10).h(1.5).bg(t.input),
    ];
    const row = (item, i, nested, end) => {
      const on = i === this.at;
      const folder = item.kind === "folder";
      return h_flex().id(`row-${item.kind ?? "image"}-${item.path}`).relative().h(H).flex_none()
        .pl(nested ? 32 : 8).pr(10).gap(8).items_center().rounded(6).cursor_pointer().tooltip(item.path)
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_event, cx) => { this.at = i; this.use(item, cx); })
        .when(nested, (el) => el.children(branch(14, end)))
        .child(h_flex().size(20).flex_none().items_center().justify_center()
          .child(folder ? svg("mods/workspace-chrome/folder.svg").size(15).text_color(t.muted)
            : item.preview ? image(item.preview).w(20).h(20) : div().text_color(t.dim).child("…")))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(on ? t.foreground : t.muted).child(item.name));
    };
    const heading = (dir) => h_flex().id(`dir-${dir}`).h(H).flex_none().px(8).gap(8).items_center()
      .child(svg("mods/workspace-chrome/folder.svg").size(15).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(dir));
    const treeRows = () => {
      if (browse && !browse.recursive) return items.map((item, i) => row(item, i, false, false));
      const rows = [];
      items.forEach((item, i) => {
        const dir = dirOf(item.path);
        if (dir && dir !== dirOf(items[i - 1]?.path ?? "\0/")) rows.push(heading(dir));
        rows.push(row(item, i, Boolean(dir), dirOf(items[i + 1]?.path ?? "\0/") !== dir));
      });
      return rows;
    };
    const toggle = (view, icon, name) => h_flex().id(`view-${view}`).size(22).flex_none().items_center().justify_center()
      .rounded(5).cursor_pointer().tooltip(name)
      .text_color(this.view === view ? t.foreground : t.dim)
      .when(this.view === view, (el) => el.bg(t.selected))
      .when(this.view !== view, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_event, cx) => this.setView(view, cx))
      .child(svg(`mods/project-spaces/${icon}.svg`).size(14));
    return v_flex()
      .id("project-icon")
      .track_focus(this.handle)
      .on_key_down((event, cx) => this.key(event, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().gap(8).items_center()
        .when(Boolean(current), (el) => el.child(iconTile(current, iconBackground(project), this.options.fill, 18)))
        .child(div().flex_1().font_semibold().text_color(t.foreground).child(`Icon for ${label}`))
        .child(div().text_size(11).text_color(t.dim).child(count))
        .child(h_flex().gap(2).child(toggle("grid", "grid", "Grid")).child(toggle("tree", "tree", "Tree"))))
      .child(Input.new(this.input).h(32).px(10).items_center().rounded(6).border(1)
        .border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground))
      .when(Boolean(browse?.abs), (el) => el.child(h_flex().gap(10).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate()
          .child(`${machine ?? "This computer"} · ${browse.abs}${browse.recursive ? " · all subfolders" : ""}`))
        .child(div().id("icon-search-here").flex_none().cursor_pointer().text_color(t.accent)
          .hover((el) => el.text_color(t.foreground))
          .on_click((_event, cx) => this.open(browse.dir, cx, false, !browse.recursive))
          .child(browse.recursive ? "This folder only" : "Search subfolders"))))
      .child(div().relative().flex_1().min_h(0)
        .child(v_flex().id("icon-grid").size_full().overflow_y_scroll()
          .when(loading, (el) => el.child(div().p(10).text_color(t.muted).child("…")))
          .when(Boolean(error), (el) => el.child(note(error)))
          .when(Boolean(this.previewError), (el) => el.child(note(this.previewError)))
          .when(!loading && !error && !items.length && !pending, (el) => el.child(note(browse ? (browse.recursive ? "No matching images." : "No folders or images here.") : "No matching images. Type ~/ or / to browse.")))
          .when(this.view === "grid", (el) => el.child(h_flex().flex_wrap().gap(6).children(items.map(tile))))
          .when(this.view === "tree", (el) => el.children(treeRows()))
          .when(browse ? Boolean(browse.more) : this.total > LIMIT, (el) => el.child(div().p(10).text_size(11.5).text_color(t.dim).child(`Showing the first ${LIMIT} images. Filter to narrow it down.`))))
        .child(Scrollbar.vertical("icon-grid").absolute().inset_0()))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(h_flex().gap(12).items_center().text_size(11).text_color(t.dim)
        .child(link("icon-file", machine ? "From this computer…" : "Choose file…", (_event, cx) => this.chooseFile(cx)))
        .child(div().flex_1())
        .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
        .child(this.busy ? "saving…" : `${this.view === "tree" ? "↑↓" : "↑↓←→"} choose · ↵ open · esc close`));
  }
}
