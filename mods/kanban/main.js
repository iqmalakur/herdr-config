import { View, div, svg } from "gpui-kit";
import { Button, Popover, h_flex, v_flex, ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { fileText, plainFileText, previewPanel } from "./files.js";
import { button, projectButton } from "./ui.js";
import { projectView } from "./project-view.js";
import { currentSession, deliverContext, taskContext, taskFields, taskReference } from "./context.js";
import {
  appHome, checking, closeOverlay, exec, notify, openOverlay, props, readTextFile,
  settings, theme, window,
} from "herdr";

const columns = [
  ["todo", "Belum dikerjakan", "muted", "Rencana"],
  ["doing", "Sedang dikerjakan", "working", "Proses"],
  ["review", "Perlu tindakan Anda", "blocked", "Tinjau"],
  ["done", "Selesai", "done", "Selesai"],
];

const columnWidth = 240;
const minColumnWidth = 210;
const columnGap = 12;
const boardPadding = 14;
const boardSpacing = (columns.length - 1) * columnGap + 2 * boardPadding;
const boardWidth = columns.length * minColumnWidth + boardSpacing;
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

const months = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

function localTime(value) {
  const date = new Date(value);
  const pad = number => String(number).padStart(2, "0");
  const day = [date.getDate(), months[date.getMonth()], date.getFullYear()];
  return day.join(" ") + " · " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function card(task, selected, colors, select) {
  const [priority, tone] = priorities[task.priority];
  const text = plainFileText(task.request || task.progress || task.next_step);
  const summary = text.length > 160 ? text.slice(0, 157) + "…" : text;
  return Button.new("task-" + task.id).flex().flex_col().items_start().line_height(1.4)
    .flex_none().w_full().p(12).gap(6).rounded(10).selected(selected)
    .accessibility_label(taskReference(task) + " " + task.title)
    .text_color(colors.foreground)
    .bg(selected ? colors.selected : colors.surface).border(1)
    .border_color(selected ? colors.accent : colors.border)
    .focus(style => style.border_color(colors.accent))
    .cursor_pointer().hover(style => style.bg(colors.hover).cursor_pointer())
    .on_click(select)
    .child(h_flex().w_full().cursor_pointer().gap(8).text_size(12).text_color(colors.muted)
      .child(div().id("task-ref-" + task.id).cursor_pointer().flex_none().max_w("60%").font_semibold()
        .text_color(selected ? colors.accent : colors.muted)
        .tooltip(taskReference(task)).child(taskReference(task)))
      .child(div().cursor_pointer().flex_1().min_w(0).truncate().tooltip(task.project).child(task.project))
      .child(div().cursor_pointer().flex_none().text_color(colors[tone]).child(priority)))
    .child(div().w_full().cursor_pointer().font_semibold().text_size(14).child(task.title))
    .when(Boolean(task.task_type), el => el.child(
      div().cursor_pointer().text_size(12).text_color(colors.accent).child(task.task_type)
    ))
    .child(div().w_full().cursor_pointer().text_color(colors.muted).child(summary))
    .child(div().cursor_pointer().text_size(11).text_color(colors.dim)
      .child(localTime(task.updated_at)));
}

function details(task, width, colors, close, open, context) {
  const [, status, color] = columns.find(column => column[0] === task.status);
  const fields = [
    ["Prioritas", ...priorities[task.priority]],
    ...taskFields(task),
    ["Agent", task.agent],
    ["Terakhir diperbarui", localTime(task.updated_at)],
  ];
  const content = v_flex().p(18).gap(16).max_w(660)
    .child(div().id("detail-ref-" + task.id).text_color(colors.accent)
      .child(taskReference(task) + " · " + task.project))
    .child(div().text_size(18).line_height(1.35).font_semibold().child(task.title))
    .child(div().text_color(colors[color]).font_medium().child(status))
    .when(Boolean(task.request), panel => panel.child(v_flex().id("review-request")
      .gap(6).p(12).rounded(8).bg(colors.selected)
      .child(div().font_semibold().text_color(colors.accent).child("Tindakan Anda"))
      .child(fileText("review-link", task.request, colors, open))))
    .children(fields.filter(([label, text]) => text && label !== "Tindakan Anda")
      .map(([label, text, tone], index) => v_flex().gap(4)
        .child(div().text_size(12).text_color(colors.muted).child(label))
        .child(fileText("detail-link-" + index, text, colors, open)
          .when(Boolean(tone), el => el.font_medium().text_color(colors[tone])))));

  return v_flex().w(width).flex_none().h_full().min_h(0)
    .border_l(1).border_color(colors.border).bg(colors.surface)
    .child(h_flex().p(12).gap(6).flex_wrap().flex_none().justify_between()
      .bg(colors.chrome).border_b(1).border_color(colors.border)
      .child(button("close-detail", "Tutup detail", close, colors))
      .child(button("send-context", context.sending ? "Mengirim…" : "Kirim ke sesi saat ini",
        context.send, colors).disabled(context.sending)
        .bg(colors.solid).text_color(colors.solid_foreground)
        .hover(style => style.bg(colors.solid).opacity(0.9))))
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
    this.measuredWidth = 0;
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
    const current = options.find(project => project.id === this.projectId) ?? options[0];
    const select = (id, cx) => {
      this.filterOpen = false;
      this.projectId = id;
      const selected = this.tasks.find(task => task.id === this.selected);
      const project = options.find(item => item.id === id);
      if (id !== null && selected?.project !== project.name) {
        this.selected = null;
        this.preview = null;
      }
      cx.notify();
    };

    const trigger = h_flex().id("project-filter").items_center().gap(8).h(32)
      .px(10).rounded(6).border(1).cursor_pointer().accessibility_label("Filter proyek")
      .border_color(current.id === null ? colors.input : colors.accent)
      .text_color(current.id === null ? colors.foreground : colors.accent)
      .hover(style => style.bg(colors.hover))
      .child(div().max_w(Math.max(80, Math.min(180, this.width - 224))).truncate().child(current.name))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(14));
    const menu = v_flex().w(260).max_h(320).overflow_y_scrollbar().p(6).gap(2)
      .bg(colors.popover).rounded(8).border(1).border_color(colors.border)
      .children(options.map(project =>
        projectButton(project, current.id === project.id, colors, select)));
    return Popover.new("project-filters").open(Boolean(this.filterOpen))
      .on_open_change((open, cx) => {
        this.filterOpen = open;
        cx.notify();
      }).trigger(trigger).content(menu);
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

  get width() {
    return this.measuredWidth / settings().zoom;
  }

  get narrow() {
    return this.width < columns.length * columnWidth + boardSpacing + sidebarWidth;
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
    if (width === this.measuredWidth) return;
    const previous = this.width;
    this.measuredWidth = width;
    if (this.width < boardWidth && previous >= boardWidth && this.lastColumn) {
      this.boardScroll.scroll_to_item(this.lastColumn);
    }
    cx.notify();
  }

  columnNavigation(groups, colors) {
    return h_flex().id("column-navigation").flex_none().px(12).pt(10).gap(4)
      .overflow_x_scroll().children(columns.map(([status, label, color, short], index) => {
        const count = groups[index].length;
        return button("jump-" + status, short + " " + count, () => {
          this.boardScroll.scroll_to_item(index);
        }, colors).tooltip(label).flex_1().min_w(74)
          .text_color(colors[color]).bg(colors.surface);
      }));
  }

  column([status, label, color], tasks, colors) {
    const list = v_flex().gap(10).pb(10).children(tasks.map(task =>
      card(task, this.selected === task.id, colors, (_event, cx) => {
        if (!this.narrow || this.selected === null) this.select(task, cx);
      })));
    return v_flex().flex_1().min_w(minColumnWidth).h_full().min_h(0).gap(10)
      .when(this.width < boardWidth, el => el.flex_none().min_w(columnWidth).w(columnWidth))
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
    const groups = columns.map(([status]) => visible.filter(task => task.status === status));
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
          sending: this.sending,
          send: (_event, cx) => this.sendContext(detail, cx),
        }
      )));
    const board = h_flex().id("kanban-board").size_full().gap(columnGap).p(boardPadding)
      .when(this.width < boardWidth, el => el.overflow_x_scrollbar().track_scroll(this.boardScroll))
      .children(columns.map((column, index) => this.column(column, groups[index], colors)));
    const workspace = v_flex().flex_1().min_w(0).h_full()
      .when(this.width < boardWidth, panel => panel.child(this.columnNavigation(groups, colors)))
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
      .child(h_flex().flex_none().px(16).h(52).gap(12).items_center().bg(colors.chrome)
        .border_b(1).border_color(colors.border)
        .child(div().text_size(17).font_semibold().child(title))
        .when(!this.showProjects, header => header.child(this.projectFilter(colors)))
        .child(div().flex_1())
        .child(Button.new("close").size(32).flex_none().flex().items_center().justify_center()
          .rounded(6).cursor_pointer().tooltip("Tutup").accessibility_label("Tutup")
          .hover(style => style.bg(colors.hover)).focus(style => style.bg(colors.selected))
          .on_click(() => closeOverlay(props().overlay))
          .child(svg("mods/workspace-chrome/x.svg").size(14))))
      .when(this.error, panel => panel.child(div().px(16).py(8).text_color(colors.blocked)
        .child(this.showProjects ? "Gagal membaca proyek. Mencoba lagi…" : "Gagal membaca tugas. Mencoba lagi…")))
      .child(this.showProjects
        ? projectView(this.projects, this.projectId, this.width, colors, (id, cx) => {
          this.projectId = id;
          cx.notify();
        })
        : this.workspace(colors));
  }
}
