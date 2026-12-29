import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, exec, focused, layout, nextCommand, run, terminals, theme, window } from "herdr";
import { args, decode, filters, outcomes, pageSize, rowsFor, statuses, target } from "./model.js";

const root = "__TASKS_ROOT__";
const messages = {
  waiting: "Waiting for plan updates.",
  unsupported: "Task source unsupported.",
  disconnected: "Session disconnected.",
};

// Blend into the user's theme so status tints work in both light and dark layouts.
function tint(base, ink, amount) {
  if (![base, ink].every(s => /^#[0-9a-f]{6,8}$/i.test(s))) return base;
  return "#" + [1, 3, 5].map(i => {
    const a = parseInt(base.slice(i, i + 2), 16), b = parseInt(ink.slice(i, i + 2), 16);
    return Math.round(a + (b - a) * amount).toString(16).padStart(2, "0");
  }).join("");
}

function palette(t) {
  const dark = parseInt(t.surface?.slice(3, 5), 16) < 128;
  return {
    ...t,
    mint: dark ? "#8ce4c1" : "#12664e",
    amber: dark ? "#ffd27a" : "#895009",
    activeFill: dark ? "#a8e6cf" : "#18654f",
    activeText: dark ? "#142b24" : "#ffffff",
    track: tint(t.surface, t.foreground, 0.12),
    desk: tint(t.surface, t.foreground, 0.035),
  };
}

function sampling(status, data) {
  return status === "working" || ((!status || status === "unknown") && data.turn?.status === "Working");
}

function panelHidden() {
  return layout()?.children?.find(n => n.id === "tasks")?.hidden;
}

export default class Tasks extends View {
  init(_, cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.filter = "Active";
    this.graph = true;
    this.reset();
    if (checking()) {
      // Exercise graph nodes, details and scrolling during Herdr's one-render check.
      this.update({ plans: [{ id: "check", outcome: "active", steps: [
        { text: "Read plan", status: "completed", skills: [] },
        { text: "Render tasks", status: "inProgress", skills: ["test · loaded"] },
      ] }] });
      this.move(1, true);
      return;
    }
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.handle.focus();
        if (command === "graph" || command === "list") {
          this.graph = command === "graph";
          this.reveal();
        }
        if (command === "current") this.jump();
        if (command === "latest") this.toggleAction(0);
        cx.notify();
      }
    });
  }

  reset() {
    this.request = null;
    this.t = null;
    this.identity = null;
    this.data = null;
    this.note = "";
    this.filterMenu = false;
    this.activityOpen = false;
    this.openAction = null;
    this.selectFilter(this.filter);
  }

  choices() {
    return this.data?.source === "codex" ? filters : filters.slice(0, 4);
  }

  selectFilter(filter) {
    this.filterMenu = false;
    this.filter = filter;
    this.follow = true;
    this.at = 0;
    this.expanded = null;
    this.rows = [];
    this.update(this.data);
  }

  update(data) {
    const oldIndex = this.at;
    const previous = this.rows[oldIndex]?.key;
    const oldCount = this.actions().length;
    this.data = data;
    this.rows = rowsFor(data, this.filter);
    this.current = this.rows.findIndex(r => r.current);
    const found = this.rows.findIndex(r => r.key === previous);
    this.at = found >= 0 ? found : Math.max(0, Math.min(this.at, this.rows.length - 1));
    if (this.follow && this.current >= 0) this.at = this.current;
    if (this.rows[this.at]?.key !== this.expanded) this.expanded = null;
    if (this.follow && this.actions().length && this.actions().length !== oldCount) this.reveal();
    if (this.follow && this.rows.length && (this.rows[this.at]?.key !== previous || found !== oldIndex)) this.reveal();
  }

  actions() {
    return this.data?.plans?.length ? [] : this.data?.turn?.events || [];
  }

  jump() {
    if (this.current >= 0) this.move(this.current);
    else if (this.actions().length) {
      this.follow = true;
      this.reveal();
    }
  }

  reveal() {
    const count = this.actions().length;
    this.scroll.scroll_to_item(count && this.graph ? count - 1 : this.at % pageSize);
  }

  move(index, expand = false) {
    if (!this.rows.length) return;
    this.at = Math.max(0, Math.min(index, this.rows.length - 1));
    const key = this.rows[this.at].key;
    this.expanded = expand && this.expanded !== key ? key : null;
    this.follow = this.at === this.current && !this.expanded;
    this.reveal();
  }

  sync(cx, force = false) {
    if (checking()) return;
    if (panelHidden()) return this.reset();
    const t = target(focused(), terminals(), this.pin);
    const identity = JSON.stringify([t?.id, t?.pid, t?.source, t?.session, t?.gone]);
    if (identity !== this.identity) {
      this.reset();
      this.identity = identity;
      force = true;
    }
    this.t = t;
    if (!t || t.remote || t.gone) return;
    // A covered window still has a selected terminal. Keep the snapshot but
    // pause polling until macOS presents the window again.
    const signal = JSON.stringify([t.status, t.turn]);
    if (!force && !window()?.visible) {
      this.signal = null;
      return;
    }
    if (this.request || (!force && signal === this.signal)) return;
    this.signal = signal;
    const token = this.request = {};
    cx.spawn(async cx => {
      let data;
      try {
        data = decode(await exec("node", args(root, t), { timeout: 5000 }), t);
      } catch {
        data = { state: "disconnected", reason: "Check Node and the Tasks installation." };
      }
      if (this.request !== token) return;
      this.request = null;
      if (panelHidden()) return this.reset();
      if (data.session !== this.data?.session || data.source !== this.data?.source) {
        this.data = null;
        this.selectFilter(data.source === "codex" ? "Latest" : "Active");
      }
      this.update(data);
      cx.notify();
      // Status changes trigger reads through render. Only sample during a live turn.
      if (!window()?.visible) { this.signal = null; return; }
      if (sampling(t.status, data) && data.state !== "unsupported") {
        await cx.sleep(800);
        if (this.data === data) {
          if (panelHidden()) return this.reset();
          if (!window()?.visible) { this.signal = null; return; }
          const now = target(focused(), terminals(), this.pin);
          if (now && sampling(now.status, data)) this.sync(cx, true);
        }
      }
    });
  }

  togglePin() {
    if (this.pin) this.pin = null;
    else if (this.t && this.data?.session) this.pin = { id: this.t.id, source: this.data?.source || this.t.source,
      session: this.data.session };
    else { this.note = "Paste a session ID to pin."; return; }
    this.reset();
  }

  paste(cx) {
    const session = cx.read_from_clipboard()?.trim();
    if (!this.t || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(session || "")) {
      this.note = "Copy a session ID first.";
      return;
    }
    const source = session.startsWith("ses_") ? "opencode" :
      /^[a-f0-9-]{36}$/i.test(session) ? "codex" : this.t.source;
    this.pin = { id: this.t.id, source, session };
    this.reset();
  }

  hide() {
    this.pin = null;
    this.reset();
    run("layout.hide", { id: "tasks" });
  }

  key(e, cx) {
    if (e.modifiers?.control || e.modifiers?.platform || e.modifiers?.alt) return;
    switch (e.key) {
      case "up": this.move(this.at - 1); break;
      case "down": this.move(this.at + 1); break;
      case "home": this.move(0); break;
      case "end": this.move(this.rows.length - 1); break;
      case "enter": this.move(this.at, true); break;
      case "g": this.graph = !this.graph; this.reveal(); break;
      case "f": {
        const choices = this.choices();
        this.selectFilter(choices[(choices.indexOf(this.filter) + 1) % choices.length]);
        break;
      }
      case "p": this.togglePin(); break;
      case "v": this.paste(cx); break;
      case "r": this.sync(cx, true); break;
      case "c": this.jump(); break;
      case "a": this.toggleAction(0); break;
      case "escape": if (this.filterMenu) this.filterMenu = false; else this.hide(); break;
      default: return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  card(t, node, mark, label, detail, ink, strong, colored, selected = false) {
    const border = strong ? ink : selected ? t.accent : colored ? tint(t.surface, ink, 0.56) : t.border;
    node.px(12).py(9).border_1().border_color(border)
      .bg(colored ? tint(t.surface, ink, strong ? 0.13 : 0.09) : t.surface);
    const meta = h_flex().items_center().gap(6).text_size(11).font_semibold().text_color(ink)
      .child(mark).child(label.toUpperCase()).child("·").child(detail);
    return meta;
  }

  connected(t, node, i, arrow) {
    const box = v_flex().w_full().flex_shrink_0().child(node);
    if (this.graph && arrow) {
      box.child(h_flex().id("edge-" + i).h(23).w_full().items_center().justify_center()
        .text_color(t.muted).text_size(17).child("↓"));
    }
    return box;
  }

  row(r, i, t) {
    const { step, index, count, current } = r;
    const [mark, label] = statuses[step.status];
    const open = this.expanded === r.key;
    const selected = i === this.at;
    const ink = current ? t.amber : step.status === "completed" ? t.mint : t.muted;
    const colored = current || step.status === "completed";
    const node = v_flex().id("task-" + i).gap(5).rounded(8).cursor_pointer()
      .accessibility_label(label + " · " + step.text)
      .on_click((_, cx) => { this.handle.focus(); this.move(i, true); cx.notify(); });
    if (this.graph) {
      const meta = this.card(t, node, mark, label, (index + 1) + " / " + count, ink, current, colored, selected);
      node.hover(s => s.border_color(t.accent));
      if (step.skills.length) meta.child("·").child(step.skills.length + (step.skills.length === 1 ? " skill" : " skills"));
      node.child(meta);
    } else {
      node.px(7).py(6).bg(selected ? t.selected : t.surface).hover(s => s.bg(t.hover));
    }
    const line = h_flex().items_center().gap(8).w_full();
    if (!this.graph) line.child(div().text_color(ink).child(mark));
    const title = div().flex_1().min_w(0).text_size(13).child(step.text);
    if (current) title.font_semibold();
    line.child(open ? title : title.truncate());
    if (!this.graph && step.skills.length) line.child(div().text_size(11).text_color(t.mint)
      .child(step.skills.length + (step.skills.length === 1 ? " skill" : " skills")));
    node.child(line);
    if (open) {
      if (!this.graph) node.child(div().text_size(11).text_color(ink).child(label + " · " + (index + 1) + " / " + count));
      for (const text of step.skills.length ? step.skills : ["No linked skill reported"])
        node.child(div().text_color(step.skills.length ? t.mint : t.muted).text_size(12).child(text));
    }
    return this.connected(t, node, i, index + 1 < count && (i + 1) % pageSize);
  }

  progress(t, row) {
    const { done, count, outcome } = row;
    const percent = Math.round(10000 * done / count) / 100;
    const meter = h_flex().w_full().h(6).rounded(3).bg(t.track).overflow_hidden();
    if (done) meter.child(div().id("progress-fill").h_full().w(percent + "%").rounded(3).bg(t.mint));
    return v_flex().gap(7).flex_shrink_0()
      .child(h_flex().items_center().text_size(12)
        .child(div().font_semibold().child(outcomes[outcome]))
        .child(div().flex_1())
        .child(div().text_color(t.muted).child(done + " of " + count + " completed")))
      .child(meter);
  }

  turnHeader(t, turn) {
    const box = v_flex().gap(6).flex_shrink_0();
    if (!turn) return box;
    const color = turn.status === "Completed" ? t.mint : turn.status === "Working" ? t.amber : t.foreground;
    const status = h_flex().items_center().gap(7).py(4)
      .child(div().size(7).rounded(4).bg(color))
      .child(div().flex_1().font_semibold().child("Turn · " + turn.status));
    if (turn.latest) status.child(div().text_size(11).text_color(t.muted).child("Latest · " + turn.latest));
    box.child(status);
    if (turn.tokens != null)
      box.child(div().text_size(12).text_color(t.muted).child("Last response · " + turn.tokens + " tokens"));
    return box;
  }

  actionKey(index) {
    const turn = this.data?.turn;
    return JSON.stringify([index, turn?.events[index], turn?.details?.[index]]);
  }

  toggleAction(index) {
    if (!this.data?.turn?.events[index]) return;
    if (this.data.plans.length) this.activityOpen = true;
    const key = this.actionKey(index);
    this.openAction = this.openAction === key ? null : key;
    if (this.actions().length) this.scroll.scroll_to_item(this.graph ? this.actions().length - 1 - index : index);
  }

  action(t, item, i, count, graph) {
    const [kind, result] = item.split(" · ");
    // The wire format is newest first, even when the graph reverses its rows.
    const index = graph ? count - 1 - i : i;
    const detail = this.data.turn.details?.[index] || {};
    const name = detail.title || kind;
    const open = this.openAction === this.actionKey(index);
    const started = result === "Started";
    const ink = result === "Completed" ? t.mint : started ? t.amber :
      result === "Failed" ? t.blocked : t.muted;
    const node = v_flex().id("action-" + index).gap(5).rounded(8).flex_shrink_0().cursor_pointer()
      .accessibility_label(name + " · " + result + (open ? " · Collapse" : " · Details"))
      .on_click((_, cx) => {
        this.handle.focus();
        this.toggleAction(index);
        cx.notify();
      });
    if (graph) {
      const mark = { Started:"◉", Completed:"✓", Failed:"✕", Returned:"↩", Declined:"⊘", Cancelled:"−" };
      const meta = this.card(t, node, mark[result] || "○", result, i === count - 1 ? "Latest" : "Action " + (i + 1),
        ink, started, ink !== t.muted, open);
      node.child(meta.child(div().flex_1()).child(open ? "▾" : "▸"));
      node.hover(s => s.border_color(t.accent));
      const title = div().text_size(13).child(name);
      node.child(started ? title.font_semibold() : title);
    } else {
      node.px(10).py(8).bg(t.desk).hover(s => s.bg(t.hover))
        .child(h_flex().items_center().gap(6)
          .child(div().flex_1().min_w(0).truncate().child(name))
          .child(div().text_size(12).text_color(ink).child(result))
          .child(div().text_color(t.muted).child(open ? "▾" : "▸")));
    }
    if (open) {
      const facts = [kind];
      if (Number.isInteger(detail.exitCode)) facts.push("Exit " + detail.exitCode);
      if (Number.isInteger(detail.durationMs)) facts.push(detail.durationMs + " ms");
      node.child(div().text_size(11).text_color(t.muted).child(facts.join(" · ")));
      if (detail.why) node.child(div().text_size(11).font_semibold().text_color(t.muted).child("WHY"));
      node.child(div().text_size(12).child(detail.why || "No reason reported."));
    }
    return graph ? this.connected(t, node, i, i + 1 < count) : node;
  }

  activity(t, turn) {
    const box = this.turnHeader(t, turn);
    if (turn.events.length) box.child(div().pt(8).text_size(11).font_semibold().text_color(t.muted).child("RECENT ACTIVITY"));
    turn.events.forEach((item, i) => box.child(this.action(t, item, i, turn.events.length, false)));
    return box;
  }

  render(cx) {
    this.sync(cx);
    const t = palette(theme()), data = this.data, id = this.t?.id;
    const bar = () => h_flex().items_center().gap(6).flex_shrink_0();
    const button = (name, text, action, active = false, hint = text) =>
      h_flex().id(name).h(27).px(8).rounded(6).items_center().justify_center()
        .cursor_pointer().text_size(12).accessibility_label(hint).tooltip(hint)
        .text_color(active ? t.activeText : t.foreground)
        .bg(active ? t.activeFill : t.raised)
        .hover(s => s.bg(active ? t.activeFill : t.hover))
        .on_click((_, cx) => { this.handle.focus(); action(cx); cx.notify(); }).child(text);
    const panel = v_flex().size_full().min_h(0).p(12).gap(10).bg(t.surface)
      .text_color(t.foreground).text_size(13).id("tasks").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx));
    const hasPlans = !!data?.plans?.length;
    const actions = this.actions();
    const showViews = hasPlans || actions.length > 0;
    const session = data?.session || this.pin?.session;
    const pin = () => button("pin", this.pin ? "Unpin session" : "Pin session", () => this.togglePin(), !!this.pin);
    const title = bar().child(div().flex_1().font_semibold().text_size(17).child("Tasks"));
    if (showViews) title
      .child(button("list", "List", () => { this.graph = false; this.reveal(); }, !this.graph))
      .child(button("graph", "Graph", () => { this.graph = true; this.reveal(); }, this.graph));
    else if (session) title.child(pin());
    panel.child(title.child(button("close", "×", () => this.hide(), false, "Close Tasks")));
    const source = data?.source || this.t?.source;
    const identity = [source === "codex" ? "Codex" : source === "opencode" ? "OpenCode" : null, id,
      session && session.length > 14 ? session.slice(0, 6) + "…" + session.slice(-4) : session].filter(Boolean).join(" · ");
    const caption = div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
      .child(identity || "No terminal selected");
    if (session) caption.id("session").tooltip(session);
    panel.child(bar().child(caption)
      .child(button("paste", "Paste ID", cx => this.paste(cx)))
      .child(button("refresh", "↻", cx => this.sync(cx, true), false, "Refresh session")));
    const controls = bar();
    if (hasPlans) controls.child(button("filter", this.filter + "  ▾", () => {
      this.filterMenu = !this.filterMenu;
    }, this.filterMenu, "Filter plans"));
    else if (actions.length) controls.child(div().font_semibold().child("Recent activity"));
    if (showViews) panel.child(controls.child(div().flex_1()).child(pin()));
    if (hasPlans && this.filterMenu) {
      const choices = this.choices();
      for (let i = 0; i < choices.length; i += 3)
        panel.child(bar().children(choices.slice(i, i + 3).map(f =>
          button(f, f, () => this.selectFilter(f), this.filter === f).px(4))));
    }
    if (this.note) panel.child(div().text_color(t.blocked).child(this.note));

    const start = Math.floor(this.at / pageSize) * pageSize;
    const row = this.rows[this.at];
    if (row) panel.child(this.progress(t, row));
    else if (actions.length) panel.child(this.turnHeader(t, data.turn));
    const canvas = this.graph && (row || actions.length);
    const list = v_flex().id("steps").flex_1().min_h(0).w_full().gap(canvas ? 0 : 4)
      .overflow_y_scrollbar().track_scroll(this.scroll).on_scroll_wheel(() => { this.follow = false; });
    const state = this.t?.remote ? "Local terminals only." : this.t?.gone ? messages.disconnected :
      !id ? "Focus a terminal to see its tasks." : !data ? "Reading session…" : messages[data.state];
    if (row) {
      this.rows.slice(start, start + pageSize).forEach((r, i) => list.child(this.row(r, start + i, t)));
    } else if (actions.length) {
      // Arrows follow event order. The compact feed shows the newest action first.
      const ordered = this.graph ? [...actions].reverse() : actions;
      ordered.forEach((item, i) => list.child(this.action(t, item, i, actions.length, this.graph)));
    } else {
      if (data?.turn && !hasPlans) list.child(this.activity(t, data.turn));
      if (state) list.child(div().text_color(t.muted).child(state));
      const reason = data?.reason || (!state && (this.filter === "Active" ? "No active tasks." : "No matching plans reported."));
      if (reason) list.child(div().pt(8).text_size(12).text_color(t.muted).child(reason));
    }
    if (canvas) {
      panel.child(v_flex().relative().flex_1().min_h(0).rounded(9).overflow_hidden()
        .bg(t.desk).border_1().border_color(t.border)
        .child(svg("mods/tasks/dots.svg").absolute().top(0).left(0).w(896).h(1280).text_color(t.foreground).opacity(0.15))
        .child(list.p(12)));
    } else panel.child(list);

    if (actions.length && data.reason)
      panel.child(div().text_size(12).text_color(t.muted).child(data.reason));
    if (actions.length && this.graph)
      panel.child(button("latest", "Go to latest action", () => this.jump()));
    const navigation = bar();
    if (this.current >= 0 && (this.graph || !this.follow))
      navigation.child(button("current", this.rows.length > pageSize ? "Current" : "Go to current task",
        () => this.move(this.current), false, "Go to current task").flex_1());
    if (this.rows.length > pageSize) {
      if (start) navigation.child(button("prev", "←", () => this.move(start - 1), false, "Previous page"));
      navigation.child(div().text_size(11).text_color(t.muted)
        .child((start / pageSize + 1) + "/" + Math.ceil(this.rows.length / pageSize)));
      if (start + pageSize < this.rows.length) navigation.child(button("next", "→", () => this.move(start + pageSize), false, "Next page"));
    }
    if ((this.current >= 0 && (this.graph || !this.follow)) || this.rows.length > pageSize) panel.child(navigation);
    if (data && (row || data.session)) {
      const count = data.skills?.length || 0;
      const summary = count ? " · " + count + (count === 1 ? " skill" : " skills") : "";
      const turn = hasPlans && data.turn ? " · " + data.turn.status : "";
      panel.child(button("activity", (this.activityOpen ? "▾  " : "▸  ") +
        "Session activity" + turn + summary, () => { this.activityOpen = !this.activityOpen; })
        .justify_start());
      if (this.activityOpen) {
        const details = v_flex().id("activity-body").max_h(220).min_h(0).gap(4).overflow_y_scrollbar();
        if (hasPlans && data.turn) details.child(this.activity(t, data.turn));
        for (const skill of data.skills || []) details.child(div().text_color(t.mint).child(skill));
        if (!count) details.child(div().text_size(12).text_color(t.muted).child("Skill activity unavailable."));
        panel.child(details);
      }
    }
    return panel;
  }
}
