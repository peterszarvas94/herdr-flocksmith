# flocksmith

Herdr's workspace with configurable sidebar trees, project icons, Git controls, and agent actions. Spaces shows where your tabs and panes live, and Agents groups running agents by project.

![flocksmith](preview.png)

## What you see

- **Spaces** is the upper half of the stock left sidebar. Machines contain projects; each project contains its main and linked worktrees. Each worktree has its own tabs. A tab with several panes has a row for each pane, with a program icon and label. A single-pane tab uses one row.
- The tree uses square branches, like `tree`: `├──` before the last sibling, `└──` for the last, and a continuous vertical line through nested rows when an ancestor has more siblings.
- **Agents** is below Spaces. It opens grouped by project. The sort menu also has **Grouped by space** and **Priority**. Terminal-backed sub-agents appear below their parent. Agents without a pane or parent appear in their project with **not in a space**.
- The tab bar, terminal area, Files and Changes panels, and status bar follow stock Herdr. All colors follow the active theme.

## How it behaves

- **Settings → Look** has seven switches for flocksmith: **Spaces tree**, **Keep empty projects**, **Project and worktree icons**, **Git controls**, **Agents panel**, **Agent organization**, and **Sidebar actions**. All are on by default. Turning off **Agents panel** gives Spaces the full sidebar list area. **New worktree from prompt…** has an **Agent** dropdown that remembers your choice.
- Click a space, tab, or pane to go there. A chevron folds a parent branch. When focus moves to a hidden pane, unfold only the machine, checkout, worktree space, and tab on its path and scroll to the focused row.
- When a descendant is blocked, a folded branch shows **Needs you**. This includes terminal-backed sub-agents even if they don't have a pane. Working agents use a spinner, done agents use a dot, and idle agents in the Agents list use a ring.
- Clicking an agent with a pane focuses it. Clicking a sub-agent or unattached agent without a pane opens a peek. Herdr's **Keep** action can give it a tab.

## Built from

- `layouts/main-projects.json`: clone of stock `main`; the `spaces` block uses `project-spaces` and the `agents` block uses `project-agents`.
- `mods/project-spaces/`: stock `spaces` with a visual tree over `spaces()` and `panes()`. Use Git's common directory to identify a checkout's worktrees, `focused()` to reveal a pane, and `terminals()` to propagate blocked status through parent links. Stock machine discovery calls `hc machine ls`.
- `mods/project-agents/`: stock `agents` with a project sort that uses `git rev-parse --git-common-dir` in the agent's working directory. Worktrees share their checkout's project. Agents outside Git fall back to their space name or folder.
- `keys.json`: the optional `layout:main-projects` section binds next and previous space shortcuts to the displayed space order.

## Watch out

- A linked worktree appears under its project even when the main checkout is closed. Projects stay in Spaces after all their worktrees close.
- Agents' internal threads are visible only to the agent itself. Herdr can show a sub-agent when it runs in its own Herdr terminal and has a parent recorded by the core.
- Git lookups run on the machine that owns the pane. No external service or additional mod is required.

## Done when

- Both mods pass `herdr-app check`, and switching to `main-projects` produces no layout errors.
- A project shows its main worktree and linked worktrees as siblings. Tabs and panes belong to their worktree.
- Clicking a worktree agent while its project, worktree, and tab are folded opens those branches and selects its exact pane.
- A terminal-backed child agent appears beneath its parent in Agents. Clicking it opens a peek until it has a pane.
- A folded branch with a blocked descendant shows **Needs you**.
