import { div } from "gpui-kit";
import { h_flex, v_flex, v_virtual_list, Scrollbar } from "gpui-base";

const linkPattern = /\[([^\]\n]+)\]\(([^()\n]+)\)/g;

export function fileText(id, text, colors, open) {
  const links = [...text.matchAll(linkPattern)];
  if (!links.length) return div().child(text);
  const row = h_flex().flex_wrap().gap_x(4);
  let start = 0;
  for (const match of links) {
    const before = text.slice(start, match.index).trim();
    if (before) row.child(div().min_w(0).child(before));
    row.child(div().id(id + "-" + match.index).cursor_pointer().text_color(colors.accent)
      .underline().tooltip(match[2]).child(match[1])
      .on_click((_event, cx) => {
        cx.stop_propagation();
        open(match[2], cx);
      }));
    start = match.index + match[0].length;
  }
  const after = text.slice(start).trim();
  if (after) row.child(div().min_w(0).child(after));
  return row;
}

export function previewPanel(file, colors, scroll, close, edit) {
  const id = "file-preview";
  const header = h_flex().flex_none().items_center().gap(10).p(10)
    .child(div().flex_1().min_w(0).truncate().child(file.reference))
    .when(Boolean(file.lines), el => el.child(
      div().id("edit-file").cursor_pointer().text_color(colors.accent)
        .on_click(edit).child("Buka di VS Code")
    ))
    .child(div().id("close-preview").cursor_pointer().on_click(close).child("Tutup pratinjau"));
  const panel = v_flex().h("42%").min_h(0).flex_none().bg(colors.surface)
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
