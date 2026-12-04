// Match the machine and absolute Git common directory used by Spaces. An
// omitted machine matches on any machine; null matches only this computer.
export function projectGroups(config) {
  const members = new Map();
  const ids = new Set();
  for (const group of Array.isArray(config) ? config : []) {
    if (typeof group?.id !== "string" || !group.id.trim() || ids.has(group.id)
      || typeof group.label !== "string" || !group.label.trim() || !Array.isArray(group.members)) continue;
    ids.add(group.id);
    for (const member of group.members) {
      if (typeof member?.commonDir !== "string" || !member.commonDir.startsWith("/")
        || typeof member.label !== "string" || !member.label.trim()) continue;
      const { commonDir, machine, label } = member;
      if (machine != null && typeof machine !== "string") continue;
      const key = machine === undefined ? commonDir : JSON.stringify([machine, commonDir]);
      if (!members.has(key)) members.set(key, { group, label });
    }
  }
  return members;
}

export function groupMember(members, repo) {
  if (!members.size) return;
  try {
    const [, commonDir] = JSON.parse(repo);
    return members.get(repo) ?? members.get(commonDir);
  } catch {
    // Older or manually edited project state may not have a Git identity.
  }
}
