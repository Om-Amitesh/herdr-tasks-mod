// Transform a personal copy of main. Keep root-only options at the root.
export function withPanel(layout) {
  if (layout?.type !== "row" || !Array.isArray(layout.children))
    throw new Error("Tasks needs a Herdr layout with a row at its root");
  const copy = structuredClone(layout);
  const matches = [];
  function visit(node) {
    if (node.id === "tasks") matches.push(node);
    node.children?.forEach(visit);
  }
  visit(copy);
  if (matches.length) {
    if (matches.length === 1 && copy.children.includes(matches[0]) &&
        matches[0].content?.mod === "tasks") return copy;
    throw new Error("Layout already uses the id tasks");
  }
  if (copy.resizable === false) throw new Error("Root row must allow resizing");
  copy.children.push({
    id: "tasks", type: "block", hidden: true, size: { px: 340 },
    min: 260, max: 900, content: { mod: "tasks" }
  });
  return copy;
}
