import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { fileText, plainFileText, previewPanel } from "./files.js";
import { button } from "./ui.js";
import { projectView } from "./project-view.js";
import { currentSession, deliverContext, taskContext, taskReference } from "./context.js";
import {
  appHome, checking, closeOverlay, exec, notify, openOverlay, props, readTextFile,
  settings, theme, window,
} from "herdr";

const columns = [
  ["todo", "Belum dikerjakan", "muted"],
  ["doing", "Sedang dikerjakan", "working"],
  ["review", "Perlu tindakan Anda", "blocked"],
  ["done", "Selesai", "done"],
];

const columnWidth = 240;
const columnGap = 12;
const boardPadding = 14;
const boardWidth = columns.length * columnWidth + (columns.length - 1) * columnGap
  + 2 * boardPadding;
const sidebarWidth = 390;

const priorities = {
  low: ["Rendah", "accent"],
  medium: ["Sedang", "working"],
  high: ["Tinggi", "blocked"],
};

function validCommand(argv) {
  return Array.isArray(argv) && argv.every(arg => typeof arg === "string" && !arg.includes("\0"))
    && /^(?:\/|[A-Za-z]:[\\/]|\\\\).+/.test(argv[0] ?? "");
}

async function readSetup(name) {
  try {
    const state = JSON.parse(await readTextFile(appHome() + "/data/setup.json"));
    const feature = state?.features?.[name];
    if (state?.ready !== true || feature?.ready !== true || !validCommand(feature.python)) {
      return null;
    }
    if (name === "projects") return feature;
    for (const tool of ["hc", "code"]) {
      if (tool in feature && !validCommand(feature[tool])) return null;
    }
    return feature;
  } catch {
    return null;
  }
}

async function runTask([command, ...args], ...action) {
  const script = appHome() + "/mods/kanban/tasks.py";
  const result = await exec(command, [...args, script, ...action]);
  if (result.code !== 0) throw new Error();
  return JSON.parse(result.stdout);
}

function localTime(value) {
  const date = new Date(value);
  const pad = number => String(number).padStart(2, "0");
  const day = [pad(date.getDate()), pad(date.getMonth() + 1), date.getFullYear()];
  return day.join("/") + " · " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function card(task, selected, colors, select) {
  const [priority, tone] = priorities[task.priority];
  const text = plainFileText(task.request || task.progress || task.next_step);
  const summary = text.length > 160 ? text.slice(0, 157) + "…" : text;
  return v_flex().id("task-" + task.id).flex_none().p(12).gap(6).rounded(8)
    .bg(selected ? colors.selected : colors.surface).border(1)
    .border_color(selected ? colors.accent : colors.border)
    .cursor_pointer().hover(style => style.bg(colors.hover).cursor_pointer())
    .on_click(select)
    .child(h_flex().cursor_pointer().gap(8).text_size(12).text_color(colors.muted)
      .child(div().id("task-ref-" + task.id).cursor_pointer().flex_none().max_w("60%").font_semibold()
        .tooltip(taskReference(task)).child(taskReference(task)))
      .child(div().cursor_pointer().flex_1().min_w(0).truncate().child(task.project))
      .child(div().cursor_pointer().flex_none().px(5).rounded(4).bg(colors.surface)
        .font_medium().text_color(colors[tone]).child(priority)))
    .child(div().cursor_pointer().font_semibold().text_size(14).child(task.title))
    .child(div().cursor_pointer().text_color(colors.muted).child(summary))
    .child(div().cursor_pointer().text_size(11).text_color(colors.dim)
      .child(localTime(task.updated_at)));
}

function details(task, width, colors, close, open, context) {
  const [, status, color] = columns.find(column => column[0] === task.status);
  const fields = [
    ["Prioritas", ...priorities[task.priority]],
    ["Tujuan", task.goal],
    ["Terakhir dikerjakan", task.progress],
    ["Tindakan Anda", task.request],
    ["Langkah berikutnya", task.next_step],
    ["Bukti dan pemeriksaan", task.evidence],
    ["Agent", task.agent],
    ["Terakhir diperbarui", localTime(task.updated_at)],
  ];
  const content = v_flex().p(18).gap(16)
    .child(div().id("detail-ref-" + task.id).text_color(colors.muted)
      .child(taskReference(task) + " · " + task.project))
    .child(div().text_size(18).line_height(1.35).font_semibold().child(task.title))
    .child(div().text_color(colors[color]).font_medium().child(status))
    .children(fields.filter(([, text]) => text).map(([label, text, tone], index) =>
      v_flex().gap(4).child(div().text_size(12).text_color(colors.muted).child(label))
        .child(fileText("detail-link-" + index, text, colors, open)
          .when(Boolean(tone), el => el.font_medium().text_color(colors[tone])))));

  return v_flex().w(width).flex_none().h_full().min_h(0)
    .border_l(1).border_color(colors.border).bg(colors.surface)
    .child(h_flex().p(12).gap(6).flex_wrap().flex_none()
      .when(context.overlay, el => el.justify_end())
      .child(button("close-detail", "Tutup detail", close, colors))
      .child(button("send-context", context.sending ? "Mengirim…" : "Kirim ke sesi saat ini",
        context.send, colors)))
    .child(div().flex_1().min_h(0).child(
      div().id("detail-" + task.id).size_full().overflow_y_scrollbar().child(content)
    ));
}

export default class Kanban extends View {
  init(_props, cx) {
    this.alert = props()?.alert;
    this.showProjects = !this.alert && props()?.view === "projects";
    this.tasks = [];
    this.projects = [];
    this.projectId = null;
    this.selected = null;
    this.origin = props()?.origin;
    this.width = 0;
    this.boardScroll = ScrollHandle.new();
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
        const setup = await readSetup(this.showProjects ? "projects" : "kanban");
        if (JSON.stringify(this.setup) !== JSON.stringify(setup)) this.setup = setup;
        if (!this.setup) {
          this.tasks = [];
          this.projects = [];
          this.projectId = null;
          this.selected = null;
          this.detailId = null;
          this.preview = null;
          this.copying = false;
          return;
        }
        if (this.alert) return;
        if (this.showProjects) {
          this.projects = await runTask(this.setup.python, "project-details");
        } else {
          const board = await runTask(this.setup.python, "board");
          this.tasks = board.tasks;
          this.projects = board.projects;
        }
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

  select(task, cx) {
    this.selected = task.id;
    this.detailId = task.id;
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
    if (this.sending || this.selected !== task.id || !this.setup) return;
    this.sending = true;
    cx.notify();
    cx.spawn(async context => {
      let attempted = false;
      try {
        const setup = this.setup;
        const board = await runTask(setup.python, "board");
        if (this.selected !== task.id || this.setup !== setup) return;
        const latest = board.tasks.find(item => item.id === task.id);
        if (!latest || latest.project !== task.project) {
          return this.showContextAlert(task.id, "Tugas atau proyek berubah. Periksa kembali kartu.");
        }
        if (!setup.hc) {
          return this.showContextAlert(task.id, "hc belum tersedia di perangkat ini.");
        }
        const source = currentSession(this.origin);
        if (source.reason) return this.showContextAlert(task.id, source.reason);
        const project = await runTask(setup.python, "resolve", "--", source.cwd);
        if (this.selected !== task.id || this.setup !== setup) return;
        const session = currentSession(this.origin);
        if (session.reason) return this.showContextAlert(task.id, session.reason);
        if (session.cwd !== source.cwd || project?.name !== latest.project) {
          return this.showContextAlert(task.id, "Direktori sesi tidak cocok dengan proyek ini.");
        }

        attempted = true;
        const rejection = await deliverContext(setup.hc, latest, session.address);
        if (rejection) {
          if (this.selected === task.id) return this.showContextAlert(task.id, rejection);
          return notify({ title: rejection, level: "warning" });
        }
        notify({
          title: "Konteks tugas " + taskReference(latest) + " terkirim",
          body: session.target,
          level: "success",
        });
        if (this.selected === task.id) closeOverlay(props().overlay);
      } catch {
        if (attempted) {
          notify({
            title: "Pengiriman tugas " + taskReference(task) + " belum terkonfirmasi",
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
      if (this.copying || !this.setup) return;
      this.copying = true;
      cx.spawn(async context => {
        try {
          const board = await runTask(this.setup.python, "board");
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
    if (!this.setup) return;
    this.select(task, cx);
    const file = { reference };
    this.preview = file;
    cx.spawn(async context => {
      try {
        const result = await runTask(this.setup.python, "preview", taskReference(task), "--", reference);
        if (this.preview !== file) return;
        Object.assign(file, result);
        this.scroll.scroll_to_item((file.line ?? 1) - 1, "center");
      } catch {
        file.error = "File tidak tersedia atau tidak dapat ditampilkan.";
      }
      context.notify();
    });
  }

  editFile(cx) {
    if (!this.setup?.code) return;
    const [command, ...args] = this.setup.code;
    const file = this.preview;
    const target = file.line ? file.path + ":" + file.line : file.path;
    cx.spawn(async context => {
      try {
        const result = await exec(command, [...args, "--goto", target]);
        if (result.code === 0) return;
      } catch {}
      file.error = "VS Code tidak dapat membuka file ini.";
      context.notify();
    });
  }

  get narrow() {
    return this.width < boardWidth + sidebarWidth;
  }

  rememberColumn(cx) {
    if (this.width >= boardWidth || this.measuring) return;
    // Scroll handles report the last completed layout.
    this.measuring = cx.timer.after(30, () => {
      this.measuring = null;
      if (this.width >= boardWidth) return;
      const right = this.boardScroll.offset().x + this.width - boardPadding;
      const count = Math.floor((right + columnGap) / (columnWidth + columnGap));
      this.lastColumn = Math.max(0, count - 1);
    });
  }

  resize(width, cx) {
    const next = width / settings().zoom;
    if (next === this.width) return;
    if (next < boardWidth && this.width >= boardWidth && this.lastColumn) {
      this.boardScroll.scroll_to_item(this.lastColumn);
    }
    this.width = next;
    cx.notify();
  }

  column([status, label, color], visible, colors) {
    const tasks = visible.filter(task => task.status === status);
    const list = v_flex().gap(10).pb(10).children(tasks.map(task =>
      card(task, this.selected === task.id, colors, (_event, cx) => {
        if (!this.narrow || this.selected === null) this.select(task, cx);
      })));
    return v_flex().flex_1().min_w(columnWidth).h_full().min_h(0).gap(10)
      .when(this.width < boardWidth, el => el.flex_none().w(columnWidth))
      .child(h_flex().flex_none().gap(7).items_center().h(32)
        .child(div().size(7).rounded(4).bg(colors[color]))
        .child(div().min_w(0).font_semibold().child(label))
        .child(div().flex_none().text_color(colors.muted).child(String(tasks.length))))
      .child(div().flex_1().min_h(0).child(
        div().id("column-" + status).size_full().overflow_y_scrollbar().child(list)
      ));
  }

  workspace(colors) {
    const narrow = this.narrow;
    const detail = this.tasks.find(task => task.id === this.detailId);
    const project = this.projects.find(item => item.id === this.projectId);
    const visible = project ? this.tasks.filter(task => task.project === project.name) : this.tasks;
    const detailWidth = narrow ? this.width : sidebarWidth;
    const sidebar = div().id("detail-sidebar").h_full().flex_none().overflow_hidden()
      .w(detail && this.selected !== null ? detailWidth : 0)
      .when(narrow, el => el.absolute().right(0).top(0)
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation()))
      .when(!narrow, el => el.transition("width", { duration: 220, easing: "ease-in-out" }))
      .when(Boolean(detail), el => el.child(details(
        detail, detailWidth, colors, (_event, cx) => {
          this.selected = null;
          this.preview = null;
          cx.notify();
        }, (reference, cx) => this.openFile(detail, reference, cx), {
          overlay: narrow,
          sending: this.sending,
          send: (_event, cx) => this.sendContext(detail, cx),
        }
      )));
    const board = h_flex().id("kanban-board").size_full().gap(columnGap).p(boardPadding)
      .when(this.width < boardWidth, el => el.overflow_x_scrollbar().track_scroll(this.boardScroll))
      .children(columns.map(column => this.column(column, visible, colors)));
    const workspace = v_flex().flex_1().min_w(0).h_full()
      .child(div().flex_1().min_h(0)
        .on_scroll_wheel((_event, cx) => this.rememberColumn(cx))
        .on_window_mouse_up("left", (_event, cx) => this.rememberColumn(cx))
        .child(board));
    const preview = this.preview && previewPanel(this.preview, colors, this.scroll,
      (_event, cx) => {
        this.preview = null;
        cx.notify();
      }, this.setup?.code && ((_event, cx) => this.editFile(cx)), narrow);
    if (preview && !narrow) workspace.child(preview);
    return h_flex().relative().flex_1().min_h(0).child(workspace).child(sidebar)
      .when(Boolean(preview && narrow), el => el.child(preview));
  }

  render() {
    const colors = theme();
    const title = this.showProjects ? "Projects" : "Kanban";
    if (!this.setup) {
      const message = this.setup === null ? title + " belum aktif. Ikuti SETUP.md." : "Memeriksa setup…";
      return v_flex().size_full().p(18).gap(12).bg(colors.background).text_color(colors.foreground)
        .child(div().child(message))
        .when(Boolean(props()?.overlay), el => el.child(
          button("close", "Tutup", () => closeOverlay(props().overlay), colors)
        ));
    }
    if (this.alert) return this.contextAlert(colors);
    return v_flex().size_full().text_size(13).line_height(1.45)
      .id("kanban-modal").on_size_change(({ width }, cx) => this.resize(width, cx))
      .bg(colors.background).text_color(colors.foreground)
      .child(h_flex().flex_none().px(16).h(52).gap(12).items_center()
        .border_b(1).border_color(colors.border)
        .child(div().text_size(17).font_semibold().child(title))
        .child(this.showProjects ? div().flex_1() : this.projectFilter(colors))
        .when(this.error, el => el.child(div().text_color(colors.blocked)
          .child(this.showProjects ? "Gagal membaca proyek. Mencoba lagi…" : "Gagal membaca tugas. Mencoba lagi…")))
        .child(button("close", "Tutup", () => closeOverlay(props().overlay), colors)))
      .child(this.showProjects
        ? projectView(this.projects, this.projectId, this.width, colors, (id, cx) => {
          this.projectId = id;
          cx.notify();
        })
        : this.workspace(colors));
  }
}
