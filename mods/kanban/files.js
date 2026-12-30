import { div } from "gpui-kit";
import { h_flex, v_flex, v_virtual_list, Scrollbar } from "gpui-base";
import { button } from "./ui.js";

const linkPattern = /\[([^\]\n]+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)|\bhttps?:\/\/(?:[^\s<>"\]()]|\([^\s()]*\))+/gi;
const webUrl = /^https?:\/\/[^\s/?#]+[^\s]*$/i;

export function plainFileText(text) {
  return text.replace(linkPattern, (link, label) => label ?? link);
}

export function fileText(id, text, colors, open) {
  if (!text.includes("](") && !/https?:\/\//i.test(text)) return div().child(text);
  return v_flex().children(text.split(/\r?\n/).map((line, index) =>
    fileLine(id + "-" + index, line, colors, open)));
}

function fileLine(id, text, colors, open) {
  const row = h_flex().flex_wrap();
  const appendWords = value => {
    for (const word of value.match(/\S+\s*|\s+/g) ?? []) {
      row.child(div().min_w(0).child(word));
    }
  };

  let start = 0;
  for (const match of text.matchAll(linkPattern)) {
    const [link, label, target] = match;
    const reference = target ?? link.replace(/[.,;:!?]+$/, "");
    const external = webUrl.test(reference);
    if (!external && /^[a-z][a-z\d+.-]*:(?!\d+$)/i.test(reference)) continue;

    appendWords(text.slice(start, match.index));
    row.child(div().id(id + "-" + match.index).cursor_pointer().text_color(colors.accent)
      .min_w(0).underline().tooltip(reference).child(label ?? reference)
      .on_click((_event, cx) => {
        cx.stop_propagation();
        if (external) cx.open_url(reference);
        else open(reference, cx);
      }));
    start = match.index + (target ? link.length : reference.length);
  }
  appendWords(text.slice(start));
  return row;
}

export function previewPanel(file, colors, scroll, close, edit, overlay) {
  const id = "file-preview";
  const header = h_flex().flex_none().flex_wrap().items_center().gap(6).p(10)
    .child(div().flex_1().min_w(0).truncate().child(file.reference))
    .when(Boolean(file.lines && edit), el =>
      el.child(button("edit-file", "Buka di VS Code", edit, colors)))
    .child(button("close-preview", "Tutup preview", close, colors));
  const panel = v_flex().id("preview-panel").min_h(0).flex_none().bg(colors.surface)
    .when(overlay, el => el.absolute().inset_0()
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation()))
    .when(!overlay, el => el.h("42%"))
    .border_t(1).border_color(colors.border).child(header);
  if (file.error || !file.lines) {
    return panel.child(div().p(12).child(file.error || "Membaca file…"));
  }
  const rows = v_virtual_list(id, file.lines.length, 21, index => String(index), range =>
    file.lines.slice(range.start, range.end).map((text, offset) => {
      const number = range.start + offset + 1;
      return h_flex().h(21).items_center().px(12).gap(12).text_size(12)
        .when(number === file.line, row => row.bg(colors.selected))
        .child(div().w(56).flex_none().text_right().text_color(colors.muted).child(String(number)))
        .child(div().flex_1().min_w(0).truncate().child(text));
    }));
  return panel.child(div().relative().flex_1().min_h(0)
    .child(rows.size_full().track_scroll(scroll))
    .child(Scrollbar.vertical(id).absolute().inset_0()));
}
