import { div } from "gpui-kit";

export function button(id, label, action, colors) {
  return div().id(id).flex_none().px(10).py(6).rounded(6)
    .text_color(colors.foreground).bg(colors.raised).cursor_pointer()
    .hover(style => style.bg(colors.hover)).on_click(action).child(label);
}
