import { agents, exec, home, panes, spaces } from "herdr";

export function currentSession(task, projects, origin) {
  if (!origin?.terminal) return { reason: "Sesi asal tidak tersedia." };
  const address = origin.terminal;
  const agent = agents().find(item => item.address === address);
  if (!agent) return { reason: "Sesi tidak tersedia." };
  if (origin.shown || agent.space !== origin.space || agent.tab !== origin.tab ||
      agent.pane !== origin.pane || (agent.app ?? agent.program?.key) !== origin.app) {
    return { reason: "Sesi asal tidak dapat diverifikasi." };
  }

  const space = spaces().find(item => item.id === agent.space);
  const pane = panes().find(item => item.terminal === address &&
    item.pane === agent.pane && item.tab === agent.tab);
  if (!pane?.cwd || !space || space.machine || !space.tabs.some(tab => tab.id === agent.tab)) {
    return { reason: "Space atau tab sesi tidak dapat diverifikasi." };
  }
  const project = projects.filter(item =>
    pane.cwd === item.root || pane.cwd.startsWith(item.root + "/")
  ).sort((first, second) => second.root.length - first.root.length)[0];
  if (project?.name !== task.project) {
    return { reason: "Direktori sesi tidak cocok dengan proyek ini." };
  }

  const name = agent.program?.name || agent.app;
  if (!name) return { reason: "Agent di sesi asal tidak dapat diverifikasi." };
  if (agent.status !== "idle") {
    return { reason: "Agent belum siap menerima pesan." };
  }
  const target = [agent.space_name, "Tab " + agent.tab_name, name, agent.address].join(" · ");
  return { target, address: agent.address };
}

export function taskContext(task) {
  const fields = [
    ["Tujuan", task.goal],
    ["Terakhir dikerjakan", task.progress],
    ["Tindakan Anda", task.request],
    ["Langkah berikutnya", task.next_step],
    ["Bukti dan pemeriksaan", task.evidence],
  ];
  const heading = "Tugas #" + task.id + " · " + task.project + " · " + task.title;
  return [heading, ...fields.filter(([, value]) => value)
    .map(([label, value]) => label + ": " + value)].join("\n");
}

export async function deliverContext(task, address) {
  const result = await exec(home() + "/.local/bin/hc", [
    "send", "--if", "idle", "--json", address, taskContext(task),
  ], { timeout: 90000 });

  if (result.code === 0) {
    const response = JSON.parse(result.stdout);
    if (Number.isInteger(response.turn)) return;
  } else {
    const { error } = JSON.parse(result.stderr || result.stdout);
    if (["status_mismatch", "blocked"].includes(error?.kind)) {
      return "Agent sudah tidak idle.";
    }
    if (["not_found", "finished", "machine_unknown"].includes(error?.kind)) {
      return "Sesi asal tidak tersedia lagi.";
    }
    if (["invalid_params", "config"].includes(error?.kind)) {
      return "Herdr menolak pengiriman konteks.";
    }
  }
  throw new Error("Delivery could not be confirmed.");
}
