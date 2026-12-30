import { agents, exec, panes, settings, spaces, window } from "herdr";

export function currentSession(origin) {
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
  const nativePath = window()?.platform === "windows"
    ? /^[A-Za-z]:[\\/]/.test(pane.cwd)
    : pane.cwd.startsWith("/");
  if (settings().wsl || !nativePath) {
    return { reason: "Direktori sesi tidak dapat diverifikasi di perangkat ini." };
  }

  const name = agent.program?.name || agent.app;
  if (!name) return { reason: "Agent di sesi asal tidak dapat diverifikasi." };
  if (agent.status !== "idle") {
    return { reason: "Agent belum siap menerima pesan." };
  }
  const target = [agent.space_name, "Tab " + agent.tab_name, name, agent.address].join(" · ");
  return { target, address: agent.address, cwd: pane.cwd };
}

export function taskReference(task) {
  return task.task_ref ?? "#" + task.id;
}

export function taskFields(task) {
  return [
    ["Sumber", task.source],
    ["Jenis tugas", task.task_type],
    ["Latar belakang", task.background],
    ["Tujuan", task.goal],
    ["Scope", task.scope],
    ["Referensi", task.references],
    ["Kriteria selesai", task.acceptance_criteria],
    ["Terakhir dikerjakan", task.progress],
    ["Tindakan Anda", task.request],
    ["Langkah berikutnya", task.next_step],
    ["Bukti dan pemeriksaan", task.evidence],
  ].filter(([, value]) => value);
}

export function taskContext(task) {
  const heading = "Tugas " + taskReference(task) + " · " + task.project + " · " + task.title;
  return [heading, ...taskFields(task).map(([label, value]) => label + ": " + value)].join("\n");
}

export async function deliverContext([command, ...args], task, address) {
  const result = await exec(command, [
    ...args, "send", "--if", "idle", "--json", address, taskContext(task),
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
