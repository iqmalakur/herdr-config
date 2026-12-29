import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { projectButton } from "./ui.js";

export function projectView(projects, selectedId, width, colors, select) {
  const selected = projects.find(project => project.id === selectedId) ?? projects[0];
  if (!selected) {
    return div().id("empty-projects").p(20).text_color(colors.muted)
      .child("Belum ada proyek terdaftar.");
  }

  const stacked = width < 640;
  const list = div().id("project-list").flex_none().min_h(0).overflow_y_scrollbar()
    .bg(colors.chrome).border_color(colors.border)
    .when(stacked, el => el.w_full().max_h("30%").border_b(1))
    .when(!stacked, el => el.w(240).h_full().border_r(1))
    .child(v_flex().p(10).gap(4).children(projects.map(project =>
      projectButton(project, project.id === selected.id, colors, select))));

  const segments = selected.root.match(/[^/\\]+[/\\]*|[/\\]+/g) ?? [];
  const root = h_flex().id("project-root").flex_wrap().overflow_x_scroll()
    .children(segments.map(segment => div().flex_none().whitespace_nowrap().child(segment)));
  const detail = div().id("project-detail-" + selected.id).flex_1().min_w(0).min_h(0)
    .overflow_y_scrollbar().child(v_flex().p(stacked ? 16 : 24).gap(16)
      .child(h_flex().items_center().flex_wrap().gap(10)
        .child(div().text_size(20).font_semibold().child(selected.name))
        .when(Boolean(selected.code), row => row.child(div().id("project-code")
          .text_size(12).text_color(colors.accent).tooltip("Kode proyek").child(selected.code))))
      .child(v_flex().gap(4)
        .child(div().text_size(12).text_color(colors.muted).child("Direktori proyek"))
        .child(root))
      .child(v_flex().gap(8).pt(16).border_t(1).border_color(colors.border)
        .child(div().font_semibold().text_size(14).child("Brief"))
        .child(div().id("project-brief").when(!selected.brief, el => el.text_color(colors.muted))
          .max_w(620).text_size(14).line_height(1.55).child(selected.brief || "Belum ada brief"))));

  return (stacked ? v_flex() : h_flex()).id("projects-view").flex_1().min_h(0)
    .child(list).child(detail);
}
