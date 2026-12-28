import { agents, exec, home, panes, spaces } from "herdr";

export function sessionFor(task, projects, origin) {
  const address = origin ? origin.terminal : task.terminal;
  if (!address) return {};
  const agent = agents().find(item => item.address === address);
  if (!agent) return { error: "Sesi tidak tersedia" };
  if (origin) {
    if (origin.shown || agent.space !== origin.space || agent.tab !== origin.tab ||
        agent.pane !== origin.pane || (agent.app ?? agent.program?.key) !== origin.app) {
      return { error: "Sesi asal tidak dapat diverifikasi" };
    }
  } else {
    const names = [agent.app, agent.program?.name, agent.program?.key];
    if (!names.some(name => name?.toLowerCase() === task.agent.toLowerCase())) {
      return { error: "Agen di terminal ini telah berubah" };
    }
  }

  const space = spaces().find(item => item.id === agent.space);
  const pane = panes().find(item => item.terminal === address &&
    item.pane === agent.pane && item.tab === agent.tab);
  if (!pane?.cwd || !space || space.machine || !space.tabs.some(tab => tab.id === agent.tab)) {
    return { error: "Ruang atau tab sesi tidak dapat diverifikasi" };
  }
  const project = projects.filter(item =>
    pane.cwd === item.root || pane.cwd.startsWith(item.root + "/")
  ).sort((first, second) => second.root.length - first.root.length)[0];
  if (project?.name !== task.project) {
    return { error: "Direktori sesi tidak cocok dengan proyek ini" };
  }
  return { agent };
}

export function currentSession(task, projects, origin) {
  if (!origin?.terminal) return { reason: "Sesi asal tidak tersedia." };
  const { agent, error } = sessionFor(task, projects, origin);
  if (!agent) return { reason: error + "." };
  const name = agent.program?.name || agent.app;
  if (!name) return { reason: "Agen di sesi asal tidak dapat diverifikasi." };
  const target = [agent.space_name, "Tab " + agent.tab_name, name, agent.address].join(" · ");
  if (agent.status !== "idle") {
    return { target, reason: "Agen belum siap menerima pesan." };
  }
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
      return "Agen sudah tidak idle.";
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
