import { exec, hc, notify, terminals } from "herdr";

const TITLE_PROMPT = `Give this conversation a short title based on the current task. Use 3–8 words, with no trailing punctuation. In your shell, run hc label "$HC_TERMINAL_ID" "nested-trees.title=Your title here", replacing Your title here with the title. Do not edit any files.`;

async function regenerateOpenCode(terminal) {
  const result = await hc(["get", "--json", terminal.address]);
  if (result.code !== 0) throw new Error("Couldn’t read the OpenCode terminal.");
  const info = JSON.parse(result.stdout);
  if (info.status?.app !== "opencode") throw new Error("Couldn’t identify the current OpenCode session.");
  const argv = info.foreground?.argv ?? info.argv ?? [];
  if (argv.includes("--standalone")) throw new Error("OpenCode’s standalone server isn’t reachable from Herdr.");
  const flag = (name) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  };
  const server = flag("--server");
  const on = terminal.address.includes("/") ? terminal.address.split("/")[0] : null;
  const api = (args) => exec("opencode", ["api", ...(server ? ["--server", server] : []), ...args],
    { on, cwd: info.foreground?.cwd ?? info.cwd, timeout: 90000 });
  const sessionID = /^ses_[A-Za-z0-9]+$/;
  const reported = Object.entries(info.records ?? {}).filter(([id, record]) =>
    sessionID.test(id) && record.app === "opencode" && record.title === info.status.title,
  );
  let session = reported.length === 1 ? reported[0][0] : null;
  const resumed = flag("--session") ?? flag("-s");
  if (!session && !info.status.title && sessionID.test(resumed ?? "")) {
    // A resumed session hasn't necessarily reported its ID yet. Check its displayed title before using the launch ID.
    const current = await api(["get", `/api/session/${resumed}`]);
    if (current.code === 0 && info.title === `OC | ${JSON.parse(current.stdout).data?.title}`) session = resumed;
  }
  if (!session) throw new Error("Couldn’t identify the current OpenCode session.");
  // OpenCode's own Regenerate title action sends an empty title to invoke its title agent.
  const updated = await api(["patch", `/api/session/${session}`, "--data", '{"title":""}']);
  if (updated.code !== 0) throw new Error(updated.stderr.trim() || "OpenCode couldn’t regenerate the title.");
  if (info.labels?.["nested-trees.title"]) {
    const cleared = await hc(["label", terminal.address, "nested-trees.title="]);
    if (cleared.code !== 0) throw new Error("OpenCode updated its title, but Herdr couldn’t clear the old sidebar title.");
  }
}

export async function regenerateTitle(terminal) {
  const agent = terminals().find((t) => t.address === terminal);
  if (agent?.state !== "live" || !agent.program?.agent) {
    notify({ title: "Agent is no longer running", level: "warning" });
    return;
  }
  try {
    if (agent.program.key === "opencode") {
      await regenerateOpenCode(agent);
      return;
    }
    // Wait for this turn to finish without interrupting a busy agent.
    const result = await exec("hc", ["send", "--json", "--if", "idle", "--wait", "--timeout", "90", terminal, TITLE_PROMPT],
      { timeout: 120000 });
    if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim());
    const { wait } = JSON.parse(result.stdout);
    if (wait?.reason === "timeout") throw new Error("The agent didn’t finish in time.");
    if (wait?.reason !== "status" || !["idle", "done"].includes(wait.status)) {
      throw new Error("The agent couldn’t finish the title request.");
    }
  } catch (error) {
    notify({ title: "Couldn’t regenerate the title", body: error.message, level: "warning" });
  }
}
