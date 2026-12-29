import { View } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, placement, run, theme } from "herdr";

export default class TasksToggle extends View {
  render() {
    const panel = layout()?.children?.find(node => node.id === "tasks");
    const open = panel && !panel.hidden;
    const label = open ? "Hide Tasks" : "Show Tasks";
    const t = theme();
    const button = h_flex().id("toggle-tasks").h(28).px(9).flex_none().items_center()
      .rounded(7).cursor_pointer().accessibility_label(label).tooltip(label)
      .text_size(12.5).text_color(open ? t.foreground : t.muted)
      .hover(s => s.bg(t.hover))
      .on_click(() => run("layout.toggle", { id: "tasks" })).child("Tasks");
    if (open) button.bg(t.selected);
    if (placement()) return h_flex().w(72).justify_center().child(button);

    // Herdr's sheet-tabs aligns Files and Changes in the bottom 35 px.
    return h_flex().size_full().items_end().child(
      h_flex().h(35).items_center().child(button)
    );
  }
}
