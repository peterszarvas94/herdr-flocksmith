import { panes, run, spaces } from "herdr";

export function closeSelection(selection) {
  if (!Array.isArray(selection)) return false;

  const currentSpaces = new Map(spaces().map((space) => [space.id, space]));
  const currentTabs = new Map([...currentSpaces.values()].flatMap((space) =>
    space.tabs.map((tab) => [tab.id, { space: space.id, panes: tab.panes }])));
  const currentPanes = new Map(panes().map((pane) => [pane.pane, pane.tab]));
  const closeSpaces = new Set();
  const closeTabs = new Set();
  const closePanes = new Set();

  for (const row of selection) {
    if (row?.project && Array.isArray(row.spaceIds)) {
      for (const id of row.spaceIds) {
        if (currentSpaces.has(id)) closeSpaces.add(id);
      }
    } else if (currentSpaces.has(row?.space)) {
      if (!row.tab && !row.pane) closeSpaces.add(row.space);
      else if (currentTabs.get(row.tab)?.space === row.space) {
        if (!row.pane) closeTabs.add(row.tab);
        else if (currentPanes.get(row.pane) === row.tab) closePanes.add(row.pane);
      }
    }
  }

  // Closing a tab one pane at a time can ask again on its last pane.
  const selectedPerTab = new Map();
  for (const pane of closePanes) {
    const tab = currentPanes.get(pane);
    selectedPerTab.set(tab, (selectedPerTab.get(tab) ?? 0) + 1);
  }
  for (const [tab, count] of selectedPerTab) {
    if (count === currentTabs.get(tab).panes) closeTabs.add(tab);
  }

  // Closing a parent already closes every descendant, including panes that weren't selected.
  for (const id of closeSpaces) run("space.close", { id, confirmed: true });
  for (const id of closeTabs) {
    if (!closeSpaces.has(currentTabs.get(id).space)) run("tab.close", { id, confirmed: true });
  }
  for (const pane of closePanes) {
    const tab = currentPanes.get(pane);
    if (!closeTabs.has(tab) && !closeSpaces.has(currentTabs.get(tab).space)) run("pane.close", { pane });
  }
  return closeSpaces.size + closeTabs.size + closePanes.size > 0;
}
