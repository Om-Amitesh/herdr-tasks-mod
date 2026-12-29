// Transform a personal copy of main. Keep root-only options at the root.
export function withPanel(layout) {
  if (layout?.type !== "row" || !Array.isArray(layout.children))
    throw new Error("Tasks needs a Herdr layout with a row at its root");
  const copy = structuredClone(layout);
  if (copy.resizable === false) throw new Error("Root row must allow resizing");

  let panel, toggle, tabColumn, hasBar = false;
  function visit(node) {
    if (node.id === "tasks") {
      if (panel || !copy.children.includes(node) || node.content?.mod !== "tasks")
        throw new Error("Layout already uses the id tasks");
      panel = node;
    }
    if (node.id === "tasks-toggle") {
      if (toggle || node.content?.mod !== "tasks-toggle")
        throw new Error("Layout already uses the id tasks-toggle");
      toggle = node;
    }
    if (node.id === "tasks-bar") hasBar = true;
    if (node.type === "column" && node.children?.some(isTabs)) tabColumn = node;
    node.children?.forEach(visit);
    node.floating?.forEach(visit);
  }
  function isTabs(node) {
    return node.id === "tabs" && node.type === "block" && !node.hidden &&
      ["tabs", "sheet-tabs"].includes(node.content?.mod);
  }
  visit(copy);
  if (!panel) copy.children.push({
    id: "tasks", type: "block", hidden: true, size: { px: 340 },
    min: 260, max: 900, content: { mod: "tasks" }
  });
  if (toggle) return copy;

  const button = { id: "tasks-toggle", content: { mod: "tasks-toggle" } };
  if (tabColumn) {
    if (hasBar) throw new Error("Layout already uses the id tasks-bar");
    const index = tabColumn.children.findIndex(isTabs);
    // Height belongs to the row. Let the tabs fill the remaining width.
    const { size, min, max, ...tabs } = tabColumn.children[index];
    tabColumn.children[index] = {
      id: "tasks-bar", type: "row", size, min, max, resizable: false,
      children: [tabs, { ...button, type: "block", size: { px: 72 } }]
    };
  } else {
    (copy.floating ??= []).push({ ...button, edge: "right", align: "center" });
  }
  return copy;
}
