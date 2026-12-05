# flocksmith

<img src="design/lamb-in-anvil.png" alt="Peekaboo, a lamb peeking over an anvil" width="128" height="128">

A [Herdr](https://herdr.dev/) desktop layout with configurable space trees, project icons, Git controls, and agent actions.

![flocksmith in Herdr: a project with two worktrees, split panes, and a nested sub-agent](preview.png)

## Install

Ask an agent with access to your Herdr desktop configuration:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/peterszarvas94/herdr-flocksmith
```

For a manual install, copy `layouts/main-projects.json` and the directories under `mods/` into the corresponding directories in your Herdr app home. Merge the `layout:main-projects` section of `keys.json` into your existing keymap if you want space navigation to follow the sidebar order. Check the mods with `herdr-app check <mod directory>`, then run `herdr-app do layout.switch --name main-projects`.

Requires Herdr desktop 0.1.20 or later. flocksmith uses Herdr's built-in theme, icons, and workspace panels.

## Settings

Use the dropdown in **Spaces** or **Settings → Look → Spaces view**. **Default** shows one row per project, **Tree** nests worktrees, tabs, and panes, and **List** puts tabs, agents, and panels in one layer under each project, with the worktree branch on the right. Turn **Agents panel** off to give Spaces the full sidebar list area, or **Keep empty projects** off to hide projects without open worktrees.

## Selecting rows

In any Spaces view, Ctrl-click (or Command-click on macOS) to select separate rows. Shift-click selects a range of visible rows. Right-click a selected row and choose **Close** to close the selection.

## Project groups

The **Spaces** tree can put several repositories under one collapsible heading per machine. Use each worktree’s own menu for Git actions. Right-click the group heading to change its icon or background independently of its member repos.

In your local `layouts/main-projects.json`, add `project_groups` to the `project-spaces` block’s `content.props`. Each group has a stable `id` (used to save its icon), a `label`, and a `members` list. Give each member a `label` and set `commonDir` to the output of `git rev-parse --path-format=absolute --git-common-dir` in that repo. Omit `machine` to match that path on any machine, set it to `null` for this computer only, or use a Herdr machine name.

## Project icons

Right-click a project avatar in **Spaces** for **Change icon…**, **Remove icon**, and its colors. In the picker, choose a repository image, or type a path starting with `~/` or `/` to browse folders on the project's machine. **Search subfolders** finds every image below the current folder, skipping `node_modules` and anything git ignores. PNG, SVG, ICO, JPEG, WebP, and GIF are supported. The machine that holds the image needs ImageMagick (`magick`), and `rsvg-convert` for SVG.

For icons with a transparent background, the menu's **Icon background** swatches put a light, dark, or colored tile behind the icon. Without an icon, the swatches set the avatar's color from Herdr's six.

Nested worktrees use Herdr’s Git branch icon. A worktree shown on its own uses the project icon. Herdr stores project icon thumbnails locally.

## Context menus

Right-click an agent in **Spaces** or **Agents** and choose **Rename** to set its sidebar title yourself, or **Regenerate title** to have the agent write it. A pulsing ellipsis appears beside the current title during regeneration. OpenCode uses its built-in title agent. Other agents get a title request when idle. Right-click a space to open a terminal tab or copy its folder path.

Choose **Close** from a worktree, tab, pane, or agent’s context menu.

To change the project name, right-click its heading and choose **Rename project**. In the flat list, use the main worktree’s menu.

**Spaces** groups the main and linked worktrees under their project. Linked worktrees use their Git branch as the row label. Right-click a linked worktree to **Copy folder path** or **Copy worktree branch**. Each worktree has its own tabs and panes. Empty projects stay in the sidebar; click one to open its main worktree. Right-click a project and choose **Remove from sidebar**. If it has open worktrees, Herdr asks before closing their spaces and terminals. The Git worktrees stay on disk.

Drag a project or group heading to reorder it on the same machine. Drop on the top or bottom half of another heading to place it before or after, or drop on any of its children to move past that whole branch. The insertion line shows where it will land. Worktrees move with the project, and Herdr remembers the order.

On a Git project, choose **New worktree from prompt…** and describe the task. Choose OpenCode, Claude Code, or Codex from the **Agent** dropdown. flocksmith remembers your choice, uses up to five hyphen-separated parts from the first line and any ticket ID to name the branch and folder, and creates the worktree from the main checkout’s upstream (or its local HEAD if there’s no upstream). The selected agent starts there with the full prompt.

## Git controls

The counts beside a space compare its branch with its last known upstream. Click `↓` to pull with `git pull --ff-only`, or `↑` with a count to push committed changes to the upstream branch. A bare `↑` publishes a branch that has no upstream to `origin` (or the only remote) and sets it as the upstream.

## License and credits

Based on the stock [Herdr desktop app](https://github.com/herdrdev/herdr-app) layout and Spaces and Agents mods, modified for nested tabs and panes, project grouping, and attention indicators. Herdr-derived code is covered by [Apache 2.0](LICENSE-APACHE). The original prototype also used [Herdr Space Folders](https://github.com/jankeesvw/herdr-space-folders); its [MIT notice](LICENSE) is retained.
