import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { withPanel } from "./layout.mjs";
import * as model from "./tasks/model.js";

const step = (text, status = "pending") => ({ text, status, skills: [] });
const plan = (outcome, steps = [step(outcome)]) => ({ id: outcome, outcome, steps });
const ready = (plans, session = "s1") => ({ source: "codex", state: "ready", session, plans, skills: [] });
const reply = data => ({ code: 0, stdout: JSON.stringify(data) });

// Exercise the actual View with an in-memory GPUI builder that records calls.
const code = readFileSync(new URL("./tasks/main.js", import.meta.url), "utf8")
  .replace(/^import .*;$/gm, "").replace("export default class", "return class");
function harness() {
  const env = { focus: { terminal: "t1" }, hidden: false, calls: [], sleeps: [], draws: [],
    terms: ["t1", "t2"].map(address => ({ address, status: "idle", pid: 42, program: { key: "codex" } })) };
  const attached = new WeakSet();
  function builder() {
    const calls = [];
    env.draws.push(calls);
    return new Proxy({}, { get: (_, key) => function (...args) {
      assert.ok(!attached.has(this), "GPUI elements cannot change after attachment");
      if (key === "child" && typeof args[0] === "object" && args[0] !== null) {
        assert.ok(!attached.has(args[0]), "GPUI children can only be attached once");
        attached.add(args[0]);
      }
      calls.push([key, ...args]);
      return this;
    } });
  }
  const api = {
    ...model, View: class {}, div: builder, svg: builder, h_flex: builder, v_flex: builder,
    ScrollHandle: { new: () => ({ scroll_to_item(i) { env.scroll = i; } }) },
    checking: () => false, nextCommand: () => new Promise(() => {}),
    focused: () => env.focus, terminals: () => env.terms, theme: () => ({}),
    layout: () => ({ children: [{ id: "tasks", hidden: env.hidden }] }),
    window: () => ({ visible: env.visible ?? true }), run: () => {},
    exec: (name, args) => new Promise(resolve => env.calls.push({ name, args, resolve })),
  };
  const Tasks = Function(...Object.keys(api), code)(...Object.values(api));
  const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }),
    read_from_clipboard: () => env.clipboard, spawn: fn => fn(cx),
    sleep: ms => new Promise(resolve => env.sleeps.push({ ms, resolve })) };
  const view = new Tasks();
  view.init({}, cx);
  return Object.assign(env, { view, cx, render() { env.draws = []; view.render(cx); },
    key(key) { view.key({ key }, cx); } });
}

test("personal layout retains options and creates one hidden right panel", () => {
  const original = { type: "row", children: [{ id: "a" }], options: { x: {} } };
  const output = withPanel(original);
  assert.equal(original.children.length, 1);
  assert.deepEqual(output.options, original.options);
  assert.deepEqual(output.children.at(-1), { id: "tasks", type: "block", hidden: true,
    size: { px: 340 }, min: 260, max: 900, content: { mod: "tasks" } });
  assert.deepEqual(withPanel(output), output);
  assert.throws(() => withPanel({ type: "row", children: [{ id: "tasks" }] }));
  const mod = JSON.parse(readFileSync(new URL("./tasks/mod.json", import.meta.url)));
  assert.equal(mod.palette[0].command, "layout.toggle");
  assert.equal(mod.palette[0].args.id, output.children.at(-1).id);
});

test("filters preserve explicit cancelled steps and distinguish turn outcomes", () => {
  const data = ready(Object.keys(model.outcomes).map(o => plan(o, [step("a", "inProgress"), step("b", "cancelled")])));
  const decoded = model.decode(reply(data), {});
  const groups = model.filters.map(f => model.rowsFor(decoded, f));
  assert.deepEqual(groups.map(group => group.length), [4, 2, 8, 14, 2]);
  assert.deepEqual(groups[2].map(r => r.step.status), Array(4).fill(["inProgress", "cancelled"]).flat());
  assert.equal(groups[2].some(r => r.current), false);
  assert.equal(model.statuses.cancelled[1], "Cancelled");
  assert.deepEqual(model.args("/a b", { id: "t1", pid: 4, source: "codex", session: "s", status: "blocked" }),
    ["/a b/bin/tasks.mjs", "read", "--terminal", "t1", "--pid", "4", "--source", "codex", "--status", "blocked", "--session", "s"]);
});

test("skills stay scoped and only display metadata survives", () => {
  const data = ready([plan("active")]);
  data.skills.push({ name: "one", action: "loaded", args: "private" });
  data.plans[0].steps[0].skills.push({ name: "two", action: "invoked", body: "private" });
  const clean = model.decode(reply(data), {});
  assert.deepEqual(clean.skills, ["one · loaded"]);
  assert.deepEqual(clean.plans[0].steps[0].skills, ["two · invoked"]);
  assert.throws(() => model.decode(reply(data), { session: "s2" }));
  assert.throws(() => model.decode(reply(data), { source: "opencode" }));
});

test("shown terminal wins, stale async replies cannot cross focus, pin follows session", async () => {
  const h = harness();
  h.render();
  h.focus.shown = "t2";
  h.render();
  assert.equal(h.calls[1].args[3], "t2");
  h.calls[1].resolve(reply(ready([], "second")));
  h.calls[0].resolve(reply(ready([], "first")));
  await Promise.resolve();
  assert.equal(h.view.data.session, "second");
  h.key("p");
  delete h.focus.shown;
  h.render();
  assert.equal(h.calls[2].args[3], "t2");
  assert.equal(h.calls[2].args.at(-1), "second");
  h.key("p");
  h.render();
  assert.equal(h.calls[3].args[3], "t1");
  h.clipboard = "ses_test";
  h.key("v");
  h.render();
  assert.deepEqual(h.calls[4].args.slice(-4), ["--source", "opencode", "--session", "ses_test"]);
  h.key("p");
  h.focus.terminal = "remote/t1";
  h.render();
  assert.equal(h.calls.length, 5);
});

test("idle reads stop, active reads coalesce and a hidden panel drops work", async () => {
  const h = harness();
  h.render();
  h.calls[0].resolve(reply(ready([])));
  await Promise.resolve();
  h.render();
  assert.equal(h.sleeps.length, 0);
  assert.equal(h.calls.length, 1);
  h.terms[0].status = "working";
  h.render();
  h.render();
  assert.equal(h.calls.length, 2);
  h.calls[1].resolve(reply(ready([])));
  await Promise.resolve();
  h.sleeps[0].resolve();
  await Promise.resolve();
  assert.equal(h.calls.length, 3);
  h.hidden = true;
  h.calls[2].resolve(reply(ready([])));
  await Promise.resolve();
  assert.equal(h.view.data, null);
  assert.equal(h.sleeps.length, 1);
  h.hidden = false;
  h.render();
  assert.equal(h.calls.length, 4);
});

test("1k ordered graph, narrow labels, expansion, paging and manual scroll", async () => {
  const h = harness();
  const steps = Array.from({ length: 1000 }, (_, i) => step("Task " + i, i === 808 ? "inProgress" : "completed"));
  steps[808].text = "long ".repeat(300);
  h.render();
  h.calls[0].resolve(reply(ready([plan("active", steps)])));
  await Promise.resolve();
  h.render();
  assert.equal(h.view.at, 808);
  assert.equal(h.scroll, 8);
  const ids = h.draws.flat().filter(([k, v]) => k === "id" && v.startsWith("task-"));
  assert.deepEqual(ids.map(c => c[1]), Array.from({ length: 50 }, (_, i) => "task-" + (800 + i)));
  const title = () => h.draws.find(calls => calls.some(([k, v]) => k === "child" && v === steps[808].text));
  assert.ok(title().some(([k, v]) => k === "min_w" && v === 0));
  assert.ok(title().some(([k]) => k === "truncate"));
  h.key("enter");
  h.render();
  assert.ok(!title().some(([k]) => k === "truncate"));
  h.key("home");
  h.key("down");
  const selected = h.view.rows[1].key;
  steps.unshift(step("new"));
  h.view.update(ready([plan("active", steps)]));
  assert.equal(h.view.rows[h.view.at].key, selected);
  h.key("c");
  assert.equal(h.view.at, 809);
  h.draws.flat().find(([k]) => k === "on_scroll_wheel")[1]();
  steps[809].status = "completed";
  steps[810].status = "inProgress";
  h.view.update(ready([plan("active", steps)]));
  assert.equal(h.view.at, 809);
  h.key("c");
  assert.equal(h.view.at, 810);
});

test("Tasks button stays beside the tab strip when the panel is hidden", () => {
  const tabs = { id: "tabs", type: "block", size: { px: 46 }, window_drag: true, content: { mod: "sheet-tabs" } };
  const main = { type: "row", children: [{ type: "column", children: [tabs] }] };
  const output = withPanel(main);
  const bar = output.children[0].children[0];
  assert.equal(bar.type, "row");
  assert.equal(bar.size.px, 46);
  assert.equal(bar.children[0].window_drag, true);
  assert.equal(bar.children[0].size, undefined);
  assert.equal(bar.children[1].content.mod, "tasks-toggle");
  assert.equal(output.children.at(-1).hidden, true);
  assert.deepEqual(withPanel(output), output);
  assert.equal(tabs.size.px, 46);
});

test("layouts without tabs keep existing floats and get one right-edge toggle", () => {
  const original = { type: "row", children: [], floating: [{ id: "other" }] };
  const output = withPanel(original);
  assert.equal(output.floating[1].edge, "right");
  assert.equal(output.floating[1].content.mod, "tasks-toggle");
  assert.deepEqual(withPanel(output), output);
  assert.throws(() => withPanel({ type: "row", children: [{ id: "tasks-toggle" }] }), /tasks-toggle/);
});

test("the toggle reads current visibility and uses the palette command in both directions", () => {
  const source = readFileSync(new URL("./tasks-toggle/main.js", import.meta.url), "utf8")
    .replace(/^import .*;$/gm, "").replace("export default class", "return class");
  const panel = { id: "tasks", hidden: true };
  const calls = [];
  const builder = () => new Proxy({}, { get: (_, key) => function (...args) {
    calls.push([key, ...args]);
    return this;
  } });
  const api = {
    View: class {}, h_flex: builder, placement: () => null, theme: () => ({ selected: "selected" }),
    layout: () => ({ children: [panel] }),
    run(command, args) {
      assert.equal(command, "layout.toggle");
      assert.deepEqual(args, { id: "tasks" });
      panel.hidden = !panel.hidden;
    }
  };
  const Toggle = Function(...Object.keys(api), source)(...Object.values(api));
  const button = new Toggle();
  for (const label of ["Show Tasks", "Hide Tasks"]) {
    calls.length = 0;
    button.render();
    assert.ok(calls.some(([key, text]) => key === "accessibility_label" && text === label));
    assert.ok(calls.some(([key]) => key === "items_end"));
    assert.deepEqual(calls.filter(([key]) => key === "h").map(([, h]) => h).sort(), [28, 35]);
    assert.ok(calls.some(([key, r]) => key === "rounded" && r === 7));
    assert.deepEqual(calls.filter(([key]) => key === "bg"), panel.hidden ? [] : [["bg", "selected"]]);
    calls.find(([key]) => key === "on_click")[1]();
  }
  assert.equal(panel.hidden, true);
});

test("a covered desktop keeps the selected turn, pauses sampling and refreshes on return", async () => {
  const h = harness();
  h.terms[0].status = null;
  h.render();
  const turn = {status:"Working",tokens:42,events:["Command · Started"]};
  h.calls[0].resolve(reply({...ready([]), turn, reason:"No checklist reported for this turn."}));
  await Promise.resolve();
  assert.equal(h.sleeps.length,1);
  h.visible = false;
  h.sleeps[0].resolve();
  await Promise.resolve();
  h.render();
  assert.equal(h.calls.length,1);
  assert.equal(h.view.t.id,"t1");
  assert.deepEqual(h.view.data.turn,turn);
  const labels = h.draws.flat().filter(([key])=>key==="child").map(([,text])=>text);
  assert.ok(labels.some(label=>typeof label==="string" && label.includes("Turn · Working")));
  assert.ok(!labels.includes("No active tasks."));
  assert.ok(!h.draws.flat().some(([k,v])=>k==="id" && ["filter","progress-fill"].includes(v)));
  h.visible = true;
  h.render();
  assert.equal(h.calls.length,2);
  h.calls[1].resolve(reply({...ready([]), turn:{status:"Completed",events:[]}}));
  await Promise.resolve();
  assert.equal(h.sleeps.length,1);
  h.hidden = true;
  h.render();
  assert.equal(h.view.data,null);
});

test("default graph has one progress meter, centered edges and a current-task shortcut", async () => {
  const h = harness();
  h.render();
  h.calls[0].resolve(reply(ready([plan("active", [step("one","completed"),step("two","inProgress"),step("three")])])));
  await Promise.resolve();
  h.render();
  const ids = () => h.draws.flat().filter(([key])=>key==="id").map(([,id])=>id);
  assert.equal(h.view.graph,true);
  assert.equal(ids().filter(id=>id.startsWith("edge-")).length,2);
  assert.ok(ids().includes("current"));
  const progress = h.draws.find(calls=>calls.some(([k,v])=>k==="id" && v==="progress-fill"));
  assert.ok(progress.some(([k,v])=>k==="w" && v==="33.33%"));
  h.key("g");
  h.render();
  assert.ok(ids().includes("progress-fill"));
  assert.ok(!ids().some(id=>id.startsWith("edge-")));
  h.key("f");
  assert.equal(h.view.filter,"Active");
  h.key("f");
  h.render();
  assert.ok(!ids().includes("progress-fill"));
});

test("filter menu dismisses before the panel and activity expands under a checklist", async () => {
  const h = harness();
  h.render();
  h.calls[0].resolve(reply({...ready([plan("active")]),
    turn:{status:"Working",latest:"13:04:03",events:["Tool · Returned"]}}));
  await Promise.resolve();
  h.render();
  const find = id => h.draws.find(calls => calls.some(([k,v])=>k==="id" && v===id));
  const click = id => {
    find(id).find(([k])=>k==="on_click")[1](null,h.cx);
    h.render();
  };
  click("filter");
  assert.ok(find("Finished"));
  h.key("escape");
  h.render();
  assert.ok(!find("Finished"));
  assert.ok(!find("activity-body"));
  click("activity");
  assert.ok(find("activity-body"));
  assert.ok(h.draws.flat().some(([k,v])=>k==="child" && v==="Latest · 13:04:03"));
  click("filter");
  click("Finished");
  assert.equal(h.view.filter,"Finished");
  assert.ok(!find("task-0"));
});

test("a planless turn never renders recent actions as a list or graph", async () => {
  const h = harness();
  h.render();
  h.calls[0].resolve(reply({...ready([]), turn:{status:"Working",latest:"12:45:00",
    events:["Tool · Started","Command · Failed","File edit · Completed"]}}));
  await Promise.resolve();
  for (const key of ["g","a"]) {
    h.key(key);
    h.render();
    assert.deepEqual(h.view.rows,[]);
    const ids = h.draws.flat().filter(([k])=>k==="id").map(([,v])=>v);
    const labels = h.draws.flat().filter(([k,v])=>k==="child" && typeof v==="string").map(([,v])=>v);
    assert.ok(!ids.some(id=>/^(action-|edge-|task-|progress-fill|latest|graph|list|filter)/.test(id)));
    assert.doesNotMatch(labels.join(" "),/recent activity|File edit|Tool|Command/i);
  }
});

test("the latest checklist remains visible while a new turn emits only activity",async()=>{
  const h=harness();
  h.render();
  h.calls[0].resolve(reply({...ready([plan("finished",[step("Ship","completed")]),plan("interrupted")]),
    turn:{status:"Working",events:["Command · Completed"]}}));
  await Promise.resolve();
  h.render();
  assert.equal(h.view.filter,"Latest");
  assert.deepEqual(h.view.rows.map(r=>r.step.text),["Ship"]);
  assert.ok(!h.draws.flat().some(([k,v])=>k==="child" && v==="Command"));
  h.view.selectFilter("Interrupted");
  assert.deepEqual(h.view.rows.map(r=>r.step.text),["interrupted"]);
});

test("working turn status reveals one command on demand and hides it again",async()=>{
  const h=harness();
  h.render();
  const turn={status:"Working",events:["Command · Started","Command · Completed"],
    preview:{title:"npm test",state:"Started",why:"Run the offline suite.",exitCode:0,durationMs:72}};
  h.calls[0].resolve(reply({...ready([]),turn}));
  await Promise.resolve();
  h.render();
  const labels=()=>h.draws.flat().filter(([k,v])=>k==="child" && typeof v==="string").map(([,v])=>v);
  assert.ok(!labels().includes("Run the offline suite."));
  const node=h.draws.find(calls=>calls.some(([k,v])=>k==="id" && v==="activity"));
  node.find(([k])=>k==="on_click")[1](null,h.cx);
  h.render();
  assert.ok(labels().some(v=>v.includes("npm test")));
  assert.ok(labels().includes("Run the offline suite."));
  assert.ok(labels().some(v=>v.includes("Exit 0") && v.includes("72 ms")));
  assert.doesNotMatch(labels().join(" "),/recent activity/i);
  h.key("a");
  h.render();
  assert.ok(!labels().includes("Run the offline suite."));
});

test("a two-parent join groups cards while preserving task selection and list order", async () => {
  const h = harness();
  h.render();
  const tasks = [step("Desktop","completed"),step("Terminal","completed"),
    {...step("Verify","inProgress"),dependsOn:[1,2]},step("Independent")];
  h.calls[0].resolve(reply(ready([plan("active",tasks)])));
  await Promise.resolve();
  h.render();
  const ids = () => h.draws.flat().filter(([key])=>key==="id").map(([,id])=>id);
  assert.ok(ids().includes("join-2"));
  assert.equal(h.scroll,1);
  assert.equal(ids().filter(id=>id.startsWith("edge-")).length,1);
  h.view.move(1,true);
  assert.equal(h.scroll,0);
  h.key("g");
  h.render();
  assert.equal(h.scroll,1);
  assert.ok(!ids().includes("join-2"));
  assert.deepEqual(ids().filter(id=>/^task-/.test(id)),["task-0","task-1","task-2","task-3"]);
});

test("parents off the page stay numbered and cannot cross plans", () => {
  const steps = Array.from({length:50},()=>step("Build"));
  steps.push({...step("Check"),dependsOn:[1,50]});
  const rows = model.rowsFor(ready([plan("active",steps),plan("finished")]),"All");
  assert.deepEqual(model.pageGroups(rows,50,true).map(g=>[g.start,g.size,g.edge]),[[50,1,false],[51,1,false]]);
  assert.throws(()=>model.decode(reply(ready([plan("active",[{...step("Self"),dependsOn:[1]}])])),{}));
});

test("a parent with its own dependency shows a reference instead of a misleading fork", () => {
  const tasks = [step("Start"),{...step("Build"),dependsOn:[1]},step("Review"),
    {...step("Ship"),dependsOn:[2,3]}];
  const rows = model.rowsFor(ready([plan("active",tasks)]),"Latest");
  assert.deepEqual(model.pageGroups(rows,0,true).map(g=>[g.size,g.edge]),[[1,false],[2,true],[1,false]]);
});

test("Pi resolves a bound session, folds contiguous stages and follows the next unchecked task", async () => {
  const h = harness();
  h.terms[0].program.key = "pi";
  h.terms[0].labels = {tasks_pi:"session:5:binding"};
  const pi = { ...ready([plan("active", [
    {...step("App","completed"),stage:"Build",todoId:1},
    {...step("TUI","completed"),stage:"Build",todoId:2},
    {...step("Verify"),stage:"Test",todoId:3,dependsOn:[1,2]},
    {...step("Publish"),stage:"Test",todoId:4,dependsOn:[3]},
  ])]),source:"pi",turn:{status:"Working",events:[]} };
  h.render();
  assert.ok(h.calls[0].args.includes("pi"));
  h.calls[0].resolve(reply(pi));
  await Promise.resolve();
  h.render();
  const ids = () => h.draws.flat().filter(([k])=>k==="id").map(([,v])=>v);
  assert.equal(h.view.filter,"Latest");
  assert.equal(h.view.data.turn.status,"Working");
  assert.equal(h.view.at,2);
  assert.equal(h.view.rows[2].current,false);
  assert.equal(h.view.rows[2].next,true);
  assert.ok(ids().includes("join-2"));
  assert.ok(ids().includes("stage-0"));
  assert.ok(ids().includes("stage-2"));
  h.key("left");
  h.render();
  assert.equal(h.view.rows.length,3);
  assert.ok(!ids().includes("task-2"));
  assert.ok(!ids().includes("join-2"));
  h.key("right");
  h.key("home");
  h.key("left");
  h.render();
  assert.equal(h.view.rows.length,3);
  assert.equal(h.view.rows[1].index,2);
  assert.ok(h.draws.flat().some(([k,v])=>k==="child" && v==="After #1, #2"));
  h.key("g");
  h.key("c");
  assert.equal(h.view.rows[h.view.at].step.text,"Verify");
  h.terms[0].labels.tasks_pi="session:5:new-branch";
  h.render();
  assert.equal(h.calls.length,2);
  h.calls[1].resolve(reply({...pi,session:"other"}));
  await Promise.resolve();
  assert.equal(h.view.rows.length,4);
  h.clipboard="pi:00000000-0000-4000-8000-000000000001";
  h.key("v");
  assert.equal(h.view.pin.source,"pi");
  assert.equal(h.view.pin.session,h.clipboard.slice(3));
});

test("Pi stages preserve progress and page boundaries in long and mixed plans",()=>{
  const tasks = Array.from({length:1000},(_,i)=>({...step("Task "+i,i<52?"completed":"pending"),stage:i<60?"First":"Second"}));
  tasks[62].stage=undefined;
  const rows=model.rowsFor({...ready([plan("active",tasks)]),source:"pi"},"Latest");
  assert.equal(rows[50].stage.done,52);
  assert.equal(rows[50].stage.total,60);
  assert.equal(rows[52].next,true);
  assert.notEqual(rows[61].stage.key,rows[63].stage.key);
  assert.equal(model.pageGroups(rows,50,true).length,50);
});

test("an explicitly linked Pi checklist keeps the Codex identity and working turn", async () => {
  const h = harness();
  h.render();
  const data=ready([plan("active",[{...step("Check"),stage:"Verify",todoId:1}])]);
  h.calls[0].resolve(reply({...data,tracker:"t8",turn:{status:"Working",events:[]}}));
  await Promise.resolve();
  h.render();
  assert.equal(h.view.data.source,"codex");
  assert.equal(h.view.data.turn.status,"Working");
  assert.equal(h.view.rows[0].stage.name,"Verify");
  assert.equal(h.view.rows[0].next,true);
  assert.ok(h.draws.flat().some(([k,v])=>k==="child" && v==="Milestones from Pi · t8"));
});

test("desktop Pi refresh keys follow harness and UUID through process changes",async()=>{
  const h=harness();
  const term=h.terms[0];
  term.program.key="pi";
  term.labels={tasks_pi:"one:42:aaaaaaaa"};
  h.render();
  const pi={...ready([plan("active",[step("Keep focus")])],"one"),source:"pi"};
  h.calls[0].resolve(reply(pi));
  await Promise.resolve();
  term.pid=43;
  term.labels.tasks_pi="one:43:bbbbbbbb";
  h.render();
  assert.equal(h.calls.length,2);
  assert.equal(h.view.rows[0].step.text,"Keep focus");
  term.labels.tasks_pi="two:43:bbbbbbbb";
  h.render();
  assert.equal(h.view.rows.length,0);
  h.calls[1].resolve(reply(pi));
  await Promise.resolve();
  assert.equal(h.view.rows.length,0);
});
