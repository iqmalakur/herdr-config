import { div } from "gpui-kit";
import { Button } from "gpui-base";

export function button(id, label, action, colors) {
  return Button.new(id).flex_none().flex().items_center().justify_center()
    .h(32).px(10).rounded(6).font_medium().accessibility_label(label)
    .text_color(colors.foreground).bg(colors.raised).cursor_pointer()
    .hover(style => style.bg(colors.hover))
    .focus(style => style.border(1).border_color(colors.accent))
    .on_click(action).child(label);
}

export function projectButton(project, selected, colors, select) {
  return Button.new("project-" + project.id).flex().items_center().gap(8)
    .min_w(0).h(36).px(10).rounded(6).cursor_pointer().selected(selected)
    .accessibility_label(project.name).tooltip(project.root || project.name)
    .bg(selected ? colors.selected : colors.surface)
    .text_color(selected ? colors.accent : colors.foreground)
    .hover(style => style.bg(colors.hover))
    .focus(style => style.border(1).border_color(colors.accent))
    .on_click((_event, cx) => select(project.id, cx))
    .child(div().flex_1().min_w(0).truncate().font_medium().child(project.name))
    .when(Boolean(project.code), row => row.child(div().flex_none().text_size(12)
      .text_color(colors.muted).child(project.code)));
}
