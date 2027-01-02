export const filters = ["Active", "Finished", "Interrupted", "All", "Latest"];
export const pageSize = 50;
export const outcomes = {
  active: "Active", waiting: "Waiting", finished: "✓ Finished",
  incomplete: "Incomplete", interrupted: "⊘ Interrupted", cancelled: "− Cancelled", failed: "✕ Failed",
};
export const statuses = {
  cancelled: ["−", "Cancelled", "dim"],
  pending: ["○", "To do", "muted"],
  inProgress: ["◉", "In progress", "working"],
  completed: ["✓", "Completed", "done"],
};

export function target(focus, all, pin) {
  const id = pin?.id ?? focus?.shown ?? focus?.terminal;
  if (!id) return null;
  const term = all.find(t => t.address === id);
  const source = pin?.source || [term?.program?.key, term?.report?.app, term?.agent]
    .find(key => ["codex","opencode","pi"].includes(key));
  const pid = term?.foreground?.pid || term?.pid;
  const tracker = term?.labels?.tasks_from;
  const child = tracker && all.find(t => t.address === tracker.split(":")[1] && t.parent === id);
  return { id, source, pid, tracker, childStatus:child?.status, childBinding:child?.labels?.tasks_pi, binding: term?.labels?.tasks_pi, session: pin?.session, status: term?.status, turn: term?.turn,
    remote: id.includes("/"), gone: !term || term.state === "finished" };
}

export function args(root, t) {
  const result = [root + "/bin/tasks.mjs", "read", "--terminal", t.id];
  if (Number.isSafeInteger(t.pid) && t.pid > 0) result.push("--pid", String(t.pid));
  if (["codex","opencode","pi"].includes(t.source)) result.push("--source", t.source);
  if (t.status === "blocked") result.push("--status", "blocked");
  if (t.session) result.push("--session", t.session);
  return result;
}

function skills(items) {
  return (Array.isArray(items) ? items : []).slice(0, 32)
    .filter(s => typeof s?.name === "string" && ["loaded", "invoked"].includes(s.action))
    .map(s => s.name.slice(0, 120) + " · " + s.action.slice(0, 40));
}

export function decode(result, t) {
  if (result.code !== 0) throw Error("Read failed");
  const data = JSON.parse(result.stdout);
  if (!["ready", "waiting", "unsupported", "disconnected"].includes(data?.state) ||
      (t.session && data.session && data.session !== t.session) ||
      (t.source && data.source && data.source !== t.source))
    throw Error("Unexpected response");
  const tracker = /^t[a-z0-9]+$/.test(data.tracker) ? data.tracker : undefined;
  const plans = [];
  for (const p of (data.plans ?? []).slice(0, 100)) {
    if (!Object.hasOwn(outcomes, p.outcome) || !Array.isArray(p.steps)) continue;
    const steps = p.steps.map((s,index) => {
      if (!Object.hasOwn(statuses, s.status) || typeof s.text !== "string") throw Error("Bad step");
      const links = s.dependsOn;
      if (links !== undefined && (!Array.isArray(links) || !links.length ||
          links.some((n,i) => !Number.isInteger(n) || n <= (links[i-1] ?? 0) || n > index)))
        throw Error("Bad task links");
      const stage = (data.source === "pi" || tracker) && typeof s.stage === "string" ? s.stage.slice(0,64) : undefined;
      return { text: s.text, status: s.status, skills: skills(s.skills), dependsOn: links, stage, todoId:s.todoId };
    });
    plans.push({ id: p.id, outcome: p.outcome, steps });
  }
  const turn = ["codex","pi"].includes(data.source) && data.state === "ready" ? data.turn : undefined;
  return { source: data.source, tracker, session: data.session, state: data.state,
    turn: turn && {
      status: turn.status,
      ...(/^\d\d:\d\d:\d\d$/.test(turn.latest) ? { latest: turn.latest } : {}),
      ...(Number.isSafeInteger(turn.tokens) ? { tokens: turn.tokens } : {}),
      events: turn.events.slice(0, 5),
      ...(turn.preview ? { preview: turn.preview } : {}),
    },
    reason: typeof data.reason === "string" ? data.reason.slice(0, 300) : "",
    plans, skills: skills(data.skills) };
}

export function rowsFor(data, filter, folded = new Set()) {
  const rows = [];
  const plans = data?.plans ?? [];
  for (const plan of filter === "Latest" ? plans.slice(0, 1) : plans) {
    const live = ["active", "waiting"].includes(plan.outcome);
    const group = live ? "Active" : plan.outcome === "finished" ? "Finished" : "Interrupted";
    if (filter !== "Latest" && filter !== "All" && filter !== group) continue;
    const done = plan.steps.filter(s => s.status === "completed").length;
    const linked = plan.steps.some(s => s.dependsOn);
    const next = (data.source === "pi" || data.tracker) && !plan.steps.some(s => s.status === "inProgress")
      ? plan.steps.findIndex(s => s.status === "pending") : -1;
    const seen = new Map();
    let stage, number = 0;
    plan.steps.forEach((step, index) => {
      // Keep the original positions for progress, links and keyboard navigation.
      // A stage is one uninterrupted run, even if its title occurs again later.
      if (!step.stage) stage = undefined;
      else if (stage?.name !== step.stage) {
        const key = JSON.stringify([plan.id, index, step.stage]);
        stage = { key, name:step.stage, number:++number, start:index, total:0, done:0, folded:folded.has(key) };
      }
      if (stage) {
        stage.total++;
        if (step.status === "completed") stage.done++;
        if (stage.folded && stage.start !== index) return;
      }
      const occurrence = seen.get(step.text) || 0;
      seen.set(step.text, occurrence + 1);
      rows.push({ step, index, linked, stage, next:next === index && !stage?.folded, count: plan.steps.length, done, outcome: plan.outcome,
        key: JSON.stringify([plan.id, step.todoId ?? step.text, step.todoId ? 0 : occurrence]),
        current: live && step.status === "inProgress" });
    });
  }
  return rows;
}

// Keep keyboard indices in task order, even when two cards share a visual row.
export function pageGroups(rows, start, graph) {
  const groups = [];
  const end = Math.min(rows.length, start + pageSize);
  for (let i = start; i < end;) {
    const row = rows[i];
    const n = row.index + 1;
    const parents = rows[i+2]?.step.dependsOn;
    const pair = graph && i+2 < end && n+2 <= row.count &&
      !row.stage?.folded && row.stage === rows[i+1].stage && !rows[i+2].stage?.folded &&
      rows[i+2].index === n+1 && parents?.length === 2 && parents[0] === n && parents[1] === n+1 &&
      !rows[i+1].step.dependsOn?.includes(n);
    const size = pair ? 2 : 1;
    // A centered arrow into two cards could imply a link to the wrong parent.
    // Leave their own numbered references visible instead.
    const previous = groups[groups.length - 1];
    if (graph && previous && row.index && !pair && !row.stage?.folded && !rows[i-1].stage?.folded) {
      const links = row.step.dependsOn;
      previous.edge = previous.size === 2 || !row.linked || (links?.length === 1 && links[0] === row.index);
    }
    groups.push({ start:i, size, edge:false });
    i += size;
  }
  return groups;
}
