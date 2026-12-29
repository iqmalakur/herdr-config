import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

export function projectView(projects, selectedId, width, colors, select) {
  const selected = projects.find(project => project.id === selectedId) ?? projects[0];
  if (!selected) {
    return div().id("empty-projects").p(20).text_color(colors.muted)
      .child("Belum ada proyek terdaftar.");
  }

  const stacked = width < 640;
  const list = div().id("project-list").flex_none().min_h(0).overflow_y_scrollbar()
    .bg(colors.surface).border_color(colors.border)
    .when(stacked, el => el.w_full().h("35%").border_b(1))
    .when(!stacked, el => el.w(240).h_full().border_r(1))
    .child(v_flex().p(10).gap(4).children(projects.map(project =>
      div().id("project-" + project.id).px(12).py(9).rounded(6)
        .cursor_pointer().tooltip(project.name).truncate()
        .when(project.id === selected.id, el => el.bg(colors.selected).font_medium())
        .hover(style => style.bg(colors.hover))
        .on_click((_event, cx) => select(project.id, cx))
        .child(project.name)
    )));

  const segments = selected.root.match(/[^/\\]+[/\\]*|[/\\]+/g) ?? [];
  const root = h_flex().id("project-root").flex_wrap().overflow_x_scroll()
    .children(segments.map(segment => div().flex_none().whitespace_nowrap().child(segment)));
  const detail = div().id("project-detail-" + selected.id).flex_1().min_w(0).min_h(0)
    .overflow_y_scrollbar().child(v_flex().p(20).gap(16)
      .child(div().text_size(18).font_semibold().child(selected.name))
      .when(Boolean(selected.code), el => el.child(v_flex().gap(4)
        .child(div().text_size(12).text_color(colors.muted).child("Kode project"))
        .child(div().id("project-code").child(selected.code))))
      .child(v_flex().gap(4)
        .child(div().text_size(12).text_color(colors.muted).child("Root directory"))
        .child(root))
      .child(v_flex().gap(4)
        .child(div().text_size(12).text_color(colors.muted).child("Brief"))
        .child(div().id("project-brief").when(!selected.brief, el => el.text_color(colors.muted))
          .child(selected.brief || "Belum ada brief"))));

  return (stacked ? v_flex() : h_flex()).id("projects-view").flex_1().min_h(0)
    .child(list).child(detail);
}
