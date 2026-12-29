import { View, div, svg } from "gpui-kit";
import { Button, Popover, h_flex, v_flex } from "gpui-base";
import {
  appHome, checking, closeOverlay, exec, props, readTextFile, settings, shared, theme,
} from "herdr";


const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function number(value) {
  return value == null ? "—" : String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function periodLabel(day, period) {
  const month = months[Number(day.slice(5, 7)) - 1];
  return period === "month" ? month : Number(day.slice(8)) + " " + month;
}

function dayBefore(day) {
  return new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
}

function dateRange({ start, end }) {
  const last = dayBefore(end);
  const sameMonth = start.slice(0, 7) === last.slice(0, 7);
  const first = sameMonth ? Number(start.slice(8)) : periodLabel(start, "week");
  const year = start.slice(0, 4) === last.slice(0, 4) ? "" : " " + start.slice(0, 4);
  return first + year + " – " + periodLabel(last, "week") + " " + last.slice(0, 4);
}

function shortNumber(value) {
  if (value < 1000) return number(value);
  const unit = value >= 1e9 ? [1e9, " miliar"] : value >= 1e6 ? [1e6, " jt"] : [1000, " rb"];
  return String(Number((value / unit[0]).toFixed(2))).replace(".", ",") + unit[1];
}

function button(id, label, action, selected = false, tooltip = label) {
  const colors = theme();
  return Button.new(id).flex_none().h(32).px(10).rounded(5).cursor_pointer()
    .flex().items_center().justify_center().gap(6).font_medium()
    .accessibility_label(label).tooltip(tooltip).selected(selected)
    .bg(selected ? colors.selected : colors.surface)
    .text_color(selected ? colors.accent : colors.foreground)
    .hover(style => style.bg(colors.hover)).focus(style => style.border(1).border_color(colors.accent))
    .on_click(action).child(div().max_w(220).truncate().child(label));
}

function icon(name) {
  const path = name === "refresh" ? "frame/settings/refresh.svg" : "mods/workspace-chrome/" + name + ".svg";
  return svg(path).size(14);
}

function iconButton(id, name, label, action, disabled = false) {
  const colors = theme();
  return Button.new(id).size(32).flex_none().flex().items_center().justify_center()
    .tooltip(label).accessibility_label(label).rounded(5).disabled(disabled)
    .text_color(disabled ? colors.dim : colors.foreground)
    .when(!disabled, el => el.cursor_pointer().hover(style => style.bg(colors.hover))
      .focus(style => style.bg(colors.selected)).on_click(action))
    .child(icon(name));
}

function heading(label) {
  return div().text_size(15).font_semibold().child(label);
}

function amount(value) {
  return div().flex_none().font_family("Geist Mono").text_right().child(number(value));
}

async function runUsage(...args) {
  const state = JSON.parse(await readTextFile(appHome() + "/data/setup.json"));
  const usage = state?.features?.usage;
  const command = usage?.python;
  if (state?.ready !== true || usage?.ready !== true || !Array.isArray(command) ||
      !command.every(arg => typeof arg === "string" && !arg.includes("\0")) ||
      !/^(?:\/|[A-Za-z]:[\\/]|\\\\).+/.test(command[0] ?? "")) {
    throw new Error();
  }
  const [python, ...fixed] = command;
  const result = await exec(python, [...fixed, appHome() + "/mods/usage/usage.py", ...args]);
  if (result.code !== 0) throw new Error();
  return JSON.parse(result.stdout);
}

function chart(periods, period, selectedIndex, select, compact) {
  const colors = theme();
  const peak = Math.max(1, ...periods.map(item => item.total));
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const ceiling = [1, 2, 2.5, 5, 10].find(step => step * magnitude >= peak) * magnitude;
  const height = compact ? 112 : 152;
  const grid = [0, 0.5, 1].map(ratio =>
    h_flex().absolute().left(0).right(0).bottom(height * ratio + 24).items_center().gap(10)
      .child(div().w(58).text_right().text_size(11).text_color(colors.muted)
        .child(shortNumber(ceiling * ratio)))
      .child(div().flex_1().h(1).bg(colors.border)));
  const columns = periods.map((item, index) => {
    const selected = index === selectedIndex;
    const label = compact && period === "week"
      ? Number(item.start.slice(8)) + "/" + Number(item.start.slice(5, 7))
      : periodLabel(item.start, period);
    const title = dateRange(item) + " · " + number(item.total) + " token";
    const barHeight = item.total ? Math.max(2, Math.round(height * item.total / ceiling)) : 0;
    return Button.new("period-" + index).flex_1().min_w(0).h_full()
      .flex().flex_col().items_center().justify_end().cursor_pointer().selected(selected)
      .tooltip(title).accessibility_label(title).on_click((_event, cx) => select(item.start, cx))
      .hover(style => style.bg(colors.hover)).focus(style => style.border(1).border_color(colors.accent))
      .child(div().id("bar-" + index).w("65%").max_w(38).h(barHeight).rounded_t(3)
        .bg(selected ? colors.accent : colors.muted))
      .child(div().h(32).pt(9).text_size(11).text_center().whitespace_nowrap()
        .text_color(selected ? colors.accent : colors.muted)
        .child(compact && index % 2 === 0 && !selected ? "" : label));
  });
  return div().relative().w_full().h(height + 44).children(grid)
    .child(h_flex().absolute().left(68).right(0).bottom(0).h(height + 32).children(columns));
}

function composition(summary) {
  const colors = theme();
  const cached = summary.cached_input;
  const input = cached == null ? summary.input : summary.input - cached;
  const parts = [
    [cached == null ? "Input" : "Input baru", input, colors.accent],
    ["Cache dibaca", cached, colors.muted],
    ["Output", summary.output, colors.working],
  ];
  const details = [
    ["Cache ditulis", summary.cache_write_input],
    ["Reasoning", summary.reasoning],
  ];
  return v_flex().gap(10).min_w(0)
    .child(heading("Komposisi token"))
    .child(h_flex().h(10).rounded(3).overflow_hidden().bg(colors.raised)
      .children(parts.filter(([, value]) => value > 0).map(([name, value, color]) =>
        div().h_full().w(100 * value / summary.total + "%").bg(color)
          .tooltip(name + " · " + number(value)))))
    .children(parts.map(([name, value, color]) => h_flex().items_center().gap(8)
      .child(div().size(8).rounded(2).bg(color))
      .child(div().flex_1().child(name))
      .child(amount(value))))
    .child(v_flex().border_t(1).border_color(colors.border).pt(10).gap(8).text_color(colors.muted)
      .children(details.map(([name, value]) => h_flex().justify_between()
        .child(div().child(name)).child(amount(value)))));
}

function projectRows(rows, select) {
  const colors = theme();
  return v_flex().flex_1().min_w(0).gap(8)
    .child(heading("Proyek"))
    .child(h_flex().text_color(colors.muted).text_size(12).gap(12)
      .child(div().flex_1().child("Nama")).child(div().child("Token"))
      .child(div().w(54).text_right().child("Porsi")))
    .children(rows.map((row, index) => Button.new("project-" + index)
      .flex().flex_col().w_full().gap(6).py(6).cursor_pointer().tooltip(row.key || row.name)
      .accessibility_label(row.name + " · " + number(row.total) + " token")
      .hover(style => style.bg(colors.hover)).focus(style => style.bg(colors.selected))
      .on_click((_event, cx) => select(row.key, cx))
      .child(h_flex().w_full().items_center().gap(12)
        .child(div().flex_1().min_w(0).truncate().child(row.name))
        .child(amount(row.total))
        .child(div().w(54).text_right().text_color(colors.muted)
          .child(row.share.toFixed(1).replace(".", ",") + "%")))
      .child(div().w_full().h(3).bg(colors.raised)
        .child(div().h_full().bg(colors.accent).w(row.share + "%")))));
}

function modelRows(rows, compact) {
  const colors = theme();
  return v_flex().flex_1().min_w(0).gap(8)
    .when(!compact, el => el.flex_grow(1.45))
    .child(heading("Model dan reasoning"))
    .child(h_flex().text_color(colors.muted).text_size(12).gap(12)
      .child(div().flex_1().child("Model")).child(div().w(66).child("Effort"))
      .child(div().w(76).text_right().child("Reasoning"))
      .child(div().w(96).text_right().child("Total token")))
    .children(rows.map((row, index) => v_flex().id("model-" + index).gap(4).py(6)
      .child(h_flex().gap(12).items_center()
        .child(div().flex_1().min_w(0).truncate().tooltip(row.model).child(row.model))
        .child(div().w(66).truncate().text_color(colors.muted).child(row.effort))
        .child(amount(row.reasoning).w(76)).child(amount(row.total).w(96)))
      .when(row.median_tokens != null, el => el.child(div().id("median-" + index)
        .child(number(row.requests) + " permintaan · Median " + number(row.median_tokens))))));
}

export default class Usage extends View {
  init(_props, cx) {
    this.period = "month";
    this.anchor = null;
    this.selection = null;
    this.filters = {};
    this.width = 0;
    if (checking()) return;
    this.refresh(cx, true);
    cx.timer.every(1000, context => {
      if (shared("usage.sync") !== this.stamp || today() !== this.day) {
        this.refresh(context);
      }
    });
  }

  refresh(cx, sync = false) {
    if (checking()) return;
    this.stamp = shared("usage.sync");
    this.day = today();
    const args = ["report", this.period, this.anchor ?? this.day];
    if (this.selection) args.push("--selected", this.selection);
    for (const [key, value] of Object.entries(this.filters)) {
      if (value != null) args.push("--" + key, value);
    }
    if (this.loading) {
      this.queued = this.queued || sync;
      return;
    }
    this.loading = true;
    cx.spawn(async context => {
      try {
        if (sync && (await runUsage("status")).active) await runUsage("sync");
        const report = await runUsage(...args);
        if (this.queued === undefined) this.report = report;
        this.error = false;
      } catch {
        this.error = true;
      } finally {
        this.loading = false;
        if (this.queued !== undefined) {
          const again = this.queued;
          this.queued = undefined;
          this.refresh(context, again);
        }
        context.notify();
      }
    });
  }

  filter(name, value, cx) {
    this.menu = null;
    this.filters[name] = this.filters[name] === value ? null : value;
    this.refresh(cx);
  }

  filterControl(name, label, options) {
    const colors = theme();
    const active = this.filters[name];
    const choice = options.find(option => (option.key ?? option) === active);
    const text = choice?.name ?? choice ?? label;
    const trigger = h_flex().id("picker-" + name).h(32).px(10).gap(8).items_center()
      .rounded(5).cursor_pointer().border(1).border_color(active == null ? colors.border : colors.accent)
      .text_color(active == null ? colors.foreground : colors.accent).hover(style => style.bg(colors.hover))
      .accessibility_label(label + " · " + text)
      .child(div().max_w(190).truncate().child(text))
      .child(icon("chevron-down"));
    const menu = v_flex().w(260).max_h(280).overflow_y_scrollbar().p(6).gap(2)
      .rounded(8).bg(colors.popover).border(1).border_color(colors.border)
      .child(button("filter-" + name, label, (_event, cx) => this.filter(name, null, cx), active == null))
      .children(options.map((option, index) => {
        const value = option.key ?? option;
        return button("filter-" + name + "-" + index, option.name ?? option,
          (_event, cx) => this.filter(name, value, cx), active === value, option.key || value);
      }));
    return Popover.new("options-" + name).open(this.menu === name)
      .on_open_change((open, cx) => {
        this.menu = open ? name : null;
        cx.notify();
      }).trigger(trigger).content(menu);
  }

  content(colors) {
    const { periods, summary, projects, models, options, last_sync } = this.report;
    const index = periods.findIndex(item => item.start === this.report.selected);
    const selected = periods[index];
    const current = selected.start <= this.day && this.day < selected.end;
    const unit = this.period === "week" ? "12 pekan" : "12 bulan";
    const select = (day, cx) => {
      this.selection = day === periods.at(-1).start ? null : day;
      this.refresh(cx);
    };
    const page = (anchor, cx) => {
      this.anchor = anchor;
      this.selection = null;
      this.refresh(cx);
    };
    const width = this.width / settings().zoom;
    const compact = width < 740;
    const stacked = width < 780;
    const time = new Date(last_sync);
    const clock = [time.getHours(), time.getMinutes()].map(value => String(value).padStart(2, "0")).join(":");
    const trend = v_flex().min_w(0).gap(10)
      .when(!stacked, el => el.flex_1())
      .child(h_flex().items_center().flex_wrap().gap(10)
        .child(h_flex().items_center().gap(4)
          .child(iconButton("previous", "chevron-left", "Mundur " + unit,
            (_event, cx) => page(this.report.previous, cx), this.loading || !this.report.previous))
          .child(heading(dateRange(selected)))
          .child(iconButton("next", "chevron-right", "Maju " + unit,
            (_event, cx) => page(this.report.next, cx), this.loading || !this.report.next)))
        .when(current, el => el.child(div().text_size(12).text_color(colors.muted).child("Berjalan")))
        .child(div().flex_1())
        .child(div().id("total").font_semibold().text_size(20).child(number(summary.total)))
        .child(div().text_color(colors.muted).child("token")))
      .child(chart(periods, this.period, index, select, compact || (this.period === "week" && width < 960)));
    return v_flex().gap(20).px(compact ? 16 : 24).py(18).w_full()
      .child(h_flex().gap(8).flex_wrap().items_center()
        .child(this.filterControl("project", "Semua proyek", options.projects))
        .child(this.filterControl("model", "Semua model", options.models))
        .child(this.filterControl("effort", "Semua reasoning", options.efforts))
        .child(div().flex_1())
        .child(div().text_size(12).text_color(colors.muted)
          .child("Sinkronisasi terakhir " + clock)))
      .child(div().flex().gap(24)
        .when(stacked, row => row.flex_col()).when(!stacked, row => row.flex_row())
        .child(trend)
        .child(composition(summary).when(!stacked, panel => panel.w(248).flex_none()
          .pl(20).border_l(1).border_color(colors.border))))
      .when(summary.total === 0, el => el.child(div().text_color(colors.muted)
        .child("Tidak ada pemakaian pada periode ini.")))
      .when(summary.total > 0, el => el.child(div().id("breakdown").flex().gap(28)
        .pt(20).border_t(1).border_color(colors.border)
        .when(compact, row => row.flex_col()).when(!compact, row => row.flex_row())
        .child(projectRows(projects, (key, cx) => this.filter("project", key, cx)))
        .child(modelRows(models, compact))));
  }

  render() {
    const colors = theme();
    const choose = period => (_event, cx) => {
      this.period = period;
      this.anchor = null;
      this.selection = null;
      this.refresh(cx);
    };
    return v_flex().id("usage-dashboard").size_full().bg(colors.surface).text_color(colors.foreground)
      .text_size(13).on_size_change(({ width }, cx) => {
        this.width = width;
        cx.notify();
      })
      .child(h_flex().px(20).py(12).gap(8).items_center().flex_wrap()
        .border_b(1).border_color(colors.border).bg(colors.chrome)
        .child(div().font_semibold().text_size(17).child("Usage"))
        .child(div().text_color(colors.muted).child("Codex"))
        .child(div().flex_1())
        .child(h_flex().gap(2).p(2).bg(colors.surface).rounded(7)
          .child(button("week", "Pekan", choose("week"), this.period === "week"))
          .child(button("month", "Bulan", choose("month"), this.period === "month")))
        .child(iconButton("refresh", "refresh", "Segarkan", (_event, cx) => this.refresh(cx, true)))
        .child(iconButton("close", "x", "Tutup", () => closeOverlay(props().overlay))))
      .when(this.error || shared("usage.sync") === "error", el => el.child(div().id("warning")
        .px(20).text_color(colors.blocked).child("Pembaruan gagal. Coba segarkan kembali.")))
      .when(this.report?.active === false, el => el.child(div().id("inactive").p(20)
        .child("Pelacakan belum aktif. Minta agen untuk mulai mencatat atau mengimpor riwayat Codex.")))
      .when(Boolean(this.report?.active), el => el.child(div().flex_1().min_h(0).overflow_y_scrollbar()
        .child(this.content(colors))))
      .when(!this.report && !this.error, el => el.child(div().p(20).child("Memuat…")));
  }
}
