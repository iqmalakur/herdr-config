import { View, div } from "gpui-kit";
import { h_flex, v_flex, VirtualListScrollHandle } from "gpui-base";
import { fileText, previewPanel } from "./files.js";
import { currentSession, deliverContext, sessionFor, taskContext } from "./context.js";
import {
  appHome, checking, closeOverlay, exec, notify, openOverlay, props, run, settings, theme, window,
} from "herdr";

const columns = [
  ["todo", "Belum dikerjakan", "muted"],
  ["doing", "Sedang dikerjakan", "working"],
  ["review", "Perlu tindakan Anda", "blocked"],
  ["done", "Selesai", "done"],
];

const priorities = { low: "Rendah", medium: "Sedang", high: "Tinggi" };

async function readBoard() {
  const result = await exec("/usr/bin/python3", [
    "-B", appHome() + "/mods/kanban/tasks.py", "board",
  ]);
  if (result.code !== 0) throw new Error();
  return JSON.parse(result.stdout);
}

function localTime(value) {
  const date = new Date(value);
  const pad = number => String(number).padStart(2, "0");
  const day = [pad(date.getDate()), pad(date.getMonth() + 1), date.getFullYear()];
  return day.join("/") + " · " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function button(id, label, action, colors) {
  return div().id(id).flex_none().px(10).py(6).rounded(6)
    .text_color(colors.foreground).bg(colors.raised).cursor_pointer()
    .hover(style => style.bg(colors.hover)).on_click(action).child(label);
}

function card(task, selected, colors, select, open) {
  const text = task.request || task.progress || task.next_step;
  const summary = text.length > 160 && !text.includes("](") ? text.slice(0, 157) + "…" : text;
  return v_flex().id("task-" + task.id).flex_none().p(12).gap(6).rounded(8)
    .bg(selected ? colors.selected : colors.surface).border(1)
    .border_color(selected ? colors.accent : colors.border)
    .cursor_pointer().hover(style => style.bg(colors.hover).cursor_pointer())
    .on_click(select)
    .child(h_flex().cursor_pointer().gap(8).text_size(12).text_color(colors.muted)
      .child(div().cursor_pointer().flex_none().font_semibold().child("#" + task.id))
      .child(div().cursor_pointer().flex_1().min_w(0).truncate().child(task.project))
      .child(div().cursor_pointer().flex_none()
        .text_color(task.priority === "high" ? colors.blocked : colors.muted)
        .child(priorities[task.priority])))
    .child(div().cursor_pointer().font_semibold().text_size(14).child(task.title))
    .child(div().cursor_pointer().text_color(task.request ? colors.blocked : colors.muted)
      .child(fileText("card-" + task.id, summary, colors, open)))
    .child(div().cursor_pointer().text_size(11).text_color(colors.dim)
      .child(localTime(task.updated_at)));
}

function details(task, width, colors, close, session, focus, open, context) {
  const [, status, color] = columns.find(column => column[0] === task.status);
  const destination = session.agent;
  const fields = [
    ["Prioritas", priorities[task.priority]],
    ["Tujuan", task.goal],
    ["Terakhir dikerjakan", task.progress],
    ["Tindakan Anda", task.request],
    ["Langkah berikutnya", task.next_step],
    ["Bukti dan pemeriksaan", task.evidence],
    [destination ? "Agen dan sesi" : "Agen",
      destination ? task.agent + " · " + destination.address : task.agent],
    ["Ruang dan tab", destination && destination.space_name + " · " + destination.tab_name],
    ["Terakhir diperbarui", localTime(task.updated_at)],
  ];
  const content = v_flex().p(18).gap(16)
    .child(div().text_color(colors.muted).child(task.project))
    .child(div().text_size(18).line_height(1.35).font_semibold().child(task.title))
    .child(div().text_color(colors[color]).font_medium().child(status))
    .children(fields.filter(([, text]) => text).map(([label, text], index) =>
      v_flex().gap(4).child(div().text_size(12).text_color(colors.muted).child(label))
        .child(fileText("detail-link-" + index, text, colors, open))))
    .when(Boolean(task.terminal && session.error), el =>
      el.child(div().text_color(colors.muted).child(session.error)));

  return v_flex().w(width).flex_none().h_full().min_h(0)
    .border_l(1).border_color(colors.border).bg(colors.surface)
    .child(h_flex().p(12).gap(6).flex_wrap().flex_none()
      .child(button("close-detail", "Tutup detail", close, colors))
      .when(Boolean(destination), el => el.child(button("focus-agent", "Buka sesi", focus, colors)))
      .child(button("send-context", context.sending ? "Mengirim…" : "Kirim ke sesi saat ini",
        context.send, colors)))
    .when(Boolean(context.target), el => el.child(
      div().px(12).pb(8).text_size(12).text_color(colors.muted).child(context.target)
    ))
    .child(div().flex_1().min_h(0).child(
      div().id("detail-" + task.id).size_full().overflow_y_scrollbar().child(content)
    ));
}

export default class Kanban extends View {
  init(_props, cx) {
    this.alert = props()?.alert;
    if (this.alert) return;
    this.tasks = [];
    this.projects = [];
    this.projectId = null;
    this.selected = null;
    this.origin = props()?.origin;
    this.detailWidth = 0;
    this.scroll = VirtualListScrollHandle.new();
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(4000, context => this.refresh(context));
  }

  refresh(cx) {
    if (this.loading || !window()?.visible) return;
    this.loading = true;
    cx.spawn(async context => {
      try {
        const board = await readBoard();
        this.tasks = board.tasks;
        this.projects = board.projects;
        this.error = false;
      } catch {
        this.error = true;
      } finally {
        this.loading = false;
        context.notify();
      }
    });
  }

  projectFilter(colors) {
    const options = [{ id: null, name: "Semua proyek" }, ...this.projects];
    return h_flex().id("project-filters").gap(6).items_center().flex_1().min_w(0)
      .overflow_x_scroll()
      .children(options.map(project =>
        div().id("project-" + project.id).flex_none().px(10).py(6).rounded(6)
          .cursor_pointer().truncate().tooltip(project.name)
          .when(this.projectId === project.id, el => el.bg(colors.selected))
          .text_color(this.projectId === project.id ? colors.foreground : colors.muted)
          .hover(style => style.bg(colors.hover))
          .on_click((_event, cx) => {
            this.projectId = project.id;
            const selected = this.tasks.find(task => task.id === this.selected);
            if (project.id !== null && selected?.project !== project.name) {
              this.selected = null;
              this.preview = null;
            }
            cx.notify();
          }).child(project.name)));
  }

  focusSession(task, destination, cx) {
    cx.spawn(async context => {
      try {
        const board = await readBoard();
        if (this.selected !== task.id) return;
        const latest = board.tasks.find(item => item.id === task.id);
        const current = latest && sessionFor(latest, board.projects).agent;
        if (current && current.address === destination.address &&
            current.space === destination.space && current.tab === destination.tab &&
            current.pane === destination.pane && latest.project === task.project) {
          closeOverlay(props().overlay);
          run("agent.focus", { terminal: current.address });
          return;
        }
      } catch {
        this.error = true;
      }
      this.sessionError = task.id;
      context.notify();
    });
  }

  select(task, cx) {
    this.selected = task.id;
    this.detailId = task.id;
    this.sessionError = null;
    this.preview = null;
    cx.notify();
  }

  showContextAlert(taskId, reason) {
    openOverlay({
      mod: "kanban", kind: "dialog", modal: true, width: 400, height: 178,
      props: { alert: { taskId, reason } },
    });
  }

  sendContext(task, cx) {
    if (this.sending || this.selected !== task.id) return;
    this.sending = true;
    cx.notify();
    cx.spawn(async context => {
      let attempted = false;
      try {
        const board = await readBoard();
        if (this.selected !== task.id) return;
        const latest = board.tasks.find(item => item.id === task.id);
        if (!latest || latest.project !== task.project) {
          return this.showContextAlert(task.id, "Tugas atau proyek berubah. Periksa kembali kartu.");
        }
        const session = currentSession(latest, board.projects, this.origin);
        if (session.reason) return this.showContextAlert(task.id, session.reason);

        attempted = true;
        const rejection = await deliverContext(latest, session.address);
        if (rejection) {
          if (this.selected === task.id) return this.showContextAlert(task.id, rejection);
          return notify({ title: rejection, level: "warning" });
        }
        notify({
          title: "Konteks tugas #" + task.id + " terkirim",
          body: session.target,
          level: "success",
        });
        if (this.selected === task.id) closeOverlay(props().overlay);
      } catch {
        if (attempted) {
          notify({
            title: "Pengiriman tugas #" + task.id + " belum terkonfirmasi",
            body: "Periksa sesi sebelum mengirim ulang.",
            level: "warning",
          });
        } else {
          this.showContextAlert(task.id, "Kartu terbaru tidak dapat dibaca.");
        }
      } finally {
        this.sending = false;
        context.notify();
      }
    });
  }

  contextAlert(colors) {
    const close = () => {
      this.copying = false;
      closeOverlay(props().overlay);
    };
    const copy = (_event, cx) => {
      if (this.copying) return;
      this.copying = true;
      cx.spawn(async context => {
        try {
          const board = await readBoard();
          if (!this.copying) return;
          const task = board.tasks.find(item => item.id === this.alert.taskId);
          if (!task) throw new Error();
          context.write_to_clipboard(taskContext(task));
          close();
          notify({ title: "Konteks disalin", level: "success" });
        } catch {
          this.copying = false;
          this.copyError = "Konteks tidak dapat disalin. Coba lagi.";
          context.notify();
        }
      });
    };
    return v_flex().size_full().p(18).gap(10).bg(colors.popover)
      .text_size(13).text_color(colors.foreground)
      .child(div().font_semibold().text_size(16).child("Konteks tidak dapat dikirim"))
      .child(div().text_color(colors.muted).child(this.copyError || this.alert.reason))
      .child(div().flex_1())
      .child(h_flex().justify_end().gap(8)
        .child(button("cancel-context", "Batal", close, colors))
        .child(button("copy-context", this.copying ? "Menyalin…" : "Salin konteks", copy, colors)
          .bg(colors.solid).text_color(colors.solid_foreground)));
  }

  openFile(task, reference, cx) {
    this.select(task, cx);
    const file = { reference };
    this.preview = file;
    cx.spawn(async context => {
      try {
        const result = await exec("/usr/bin/python3", [
          "-B", appHome() + "/mods/kanban/tasks.py", "preview", String(task.id), "--", reference,
        ]);
        if (this.preview !== file) return;
        if (result.code !== 0) {
          file.error = "File tidak tersedia atau tidak dapat ditampilkan.";
        } else {
          Object.assign(file, JSON.parse(result.stdout));
          this.scroll.scroll_to_item((file.line ?? 1) - 1, "center");
        }
      } catch {
        file.error = "Gagal membuka file.";
      }
      context.notify();
    });
  }

  editFile(cx) {
    const file = this.preview;
    const target = file.line ? file.path + ":" + file.line : file.path;
    cx.spawn(async context => {
      try {
        const result = await exec("/usr/local/bin/code", ["--goto", target]);
        if (result.code === 0) return;
      } catch {}
      file.error = "VS Code tidak dapat membuka file ini.";
      context.notify();
    });
  }

  column([status, label, color], visible, colors) {
    const tasks = visible.filter(task => task.status === status);
    const list = v_flex().gap(10).pb(10).children(tasks.map(task =>
      card(task, this.selected === task.id, colors,
        (_event, cx) => this.select(task, cx),
        (reference, cx) => this.openFile(task, reference, cx))));
    return v_flex().flex_1().min_w(0).h_full().min_h(0).gap(10)
      .child(h_flex().flex_none().gap(7).items_center().h(32)
        .child(div().size(7).rounded(4).bg(colors[color]))
        .child(div().min_w(0).font_semibold().child(label))
        .child(div().flex_none().text_color(colors.muted).child(String(tasks.length))))
      .child(div().flex_1().min_h(0).child(
        div().id("column-" + status).size_full().overflow_y_scrollbar().child(list)
      ));
  }

  render() {
    const colors = theme();
    if (this.alert) return this.contextAlert(colors);
    const detail = this.tasks.find(task => task.id === this.detailId);
    const project = this.projects.find(item => item.id === this.projectId);
    const visible = project ? this.tasks.filter(task => task.project === project.name) : this.tasks;
    const sidebar = div().id("detail-sidebar").h_full().flex_none().overflow_hidden()
      .w(detail && this.selected !== null ? this.detailWidth : 0)
      .transition("width", { duration: 220, easing: "ease-in-out" })
      .when(Boolean(detail), el => {
        const session = this.sessionError === detail.id
          ? { error: "Tujuan sesi berubah. Pilih kembali kartu ini." }
          : sessionFor(detail, this.projects);
        return el.child(details(detail, this.detailWidth, colors, (_event, cx) => {
          this.selected = null;
          this.preview = null;
          cx.notify();
        }, session, (_event, cx) => this.focusSession(detail, session.agent, cx),
        (reference, cx) => this.openFile(detail, reference, cx), {
          target: currentSession(detail, this.projects, this.origin).target,
          sending: this.sending,
          send: (_event, cx) => this.sendContext(detail, cx),
        }));
      });
    const board = h_flex().flex_1().min_w(0).min_h(0).gap(12).p(14)
      .children(columns.map(column => this.column(column, visible, colors)));
    const workspace = v_flex().flex_1().min_w(0).h_full().child(board)
      .when(Boolean(this.preview), el => el.child(previewPanel(this.preview, colors, this.scroll,
        (_event, cx) => {
          this.preview = null;
          cx.notify();
        }, (_event, cx) => this.editFile(cx))));
    return v_flex().size_full().text_size(13).line_height(1.45)
      .id("kanban-modal").on_size_change(({ width }, cx) => {
        const next = Math.min(390, Math.round(width * 0.3 / settings().zoom));
        if (next === this.detailWidth) return;
        this.detailWidth = next;
        cx.notify();
      })
      .bg(colors.background).text_color(colors.foreground)
      .child(h_flex().flex_none().px(16).h(52).gap(12).items_center()
        .border_b(1).border_color(colors.border)
        .child(div().text_size(17).font_semibold().child("Kanban"))
        .child(this.projectFilter(colors))
        .when(this.error, el => el.child(div().text_color(colors.blocked)
          .child("Gagal membaca tugas. Mencoba lagi…")))
        .child(button("close", "Tutup", () => closeOverlay(props().overlay), colors)))
      .child(h_flex().flex_1().min_h(0).child(workspace).child(sidebar));
  }
}
