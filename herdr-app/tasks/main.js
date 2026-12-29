import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, exec, focused, layout, nextCommand, run, terminals, theme, window } from "herdr";
import { args, decode, filters, outcomes, pageSize, rowsFor, statuses, target } from "./model.js";

const root = "__TASKS_ROOT__";
const messages = {
  waiting: "Waiting for plan updates.",
  unsupported: "Task source unsupported.",
  disconnected: "Session disconnected.",
};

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
    this.graph = false;
    this.reset();
    if (checking()) {
      // Exercise graph nodes, details and scrolling during Herdr's one-render check.
      this.graph = true;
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
        if (command === "current" && this.current >= 0) this.move(this.current);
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
    this.selectFilter(this.filter);
  }

  selectFilter(filter) {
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
    this.data = data;
    this.rows = rowsFor(data, this.filter);
    this.current = this.rows.findIndex(r => r.current);
    const found = this.rows.findIndex(r => r.key === previous);
    this.at = found >= 0 ? found : Math.max(0, Math.min(this.at, this.rows.length - 1));
    if (this.follow && this.current >= 0) this.at = this.current;
    if (this.rows[this.at]?.key !== this.expanded) this.expanded = null;
    if (this.follow && this.rows.length && (this.rows[this.at]?.key !== previous || found !== oldIndex)) this.reveal();
  }

  reveal() {
    this.scroll.scroll_to_item(this.at % pageSize);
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
      if (data.session !== this.data?.session) {
        this.data = null;
        this.selectFilter(this.filter);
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
      case "f": this.selectFilter(filters[(filters.indexOf(this.filter) + 1) % filters.length]); break;
      case "p": this.togglePin(); break;
      case "v": this.paste(cx); break;
      case "r": this.sync(cx, true); break;
      case "c": if (this.current >= 0) this.move(this.current); break;
      case "escape": this.hide(); break;
      default: return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  row(r, i, t) {
    const { step, index, count, outcome, done } = r;
    const [mark, label, color] = statuses[step.status];
    const open = this.expanded === r.key;
    const selected = i === this.at;
    const box = v_flex().w_full().flex_shrink_0().gap(4);
    if (!index || i % pageSize === 0) {
      box.child(div().py(6).font_semibold().text_color(t.muted)
        .child(outcomes[outcome] + "  ·  " + done + " of " + count + " completed"));
    }
    const node = v_flex().id("task-" + i).gap(5).p(this.graph ? 10 : 6).rounded(7)
      .bg(selected ? t.selected : this.graph ? t.raised : t.surface)
      .cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_, cx) => { this.handle.focus(); this.move(i, true); cx.notify(); });
    const detail = mark + "  " + label + "   ·   " + (index + 1) + " / " + count;
    if (this.graph) node.border_1().border_color(selected ? t.accent : t.border);
    if (this.graph || open) node.child(div().text_size(11).text_color(t[color]).child(detail));
    const line = h_flex().gap(7).w_full();
    if (!this.graph) line.child(div().text_color(t[color]).child(mark));
    const title = div().flex_1().min_w(0).child(step.text);
    line.child(open ? title : title.truncate());
    if (step.skills.length) line.child(div().text_size(11).text_color(t.accent)
      .child(step.skills.length + (step.skills.length === 1 ? " skill" : " skills")));
    node.child(line);
    if (open) {
      for (const text of step.skills.length ? step.skills : ["No linked skill reported"])
        node.child(div().text_color(t.muted).text_size(12).child(text));
    }
    box.child(node);
    if (this.graph && index + 1 < count) box.child(div().pl(14).text_color(t.dim).child("↓"));
    return box;
  }

  render(cx) {
    this.sync(cx);
    const t = theme(), data = this.data, id = this.t?.id;
    const button = (name, text, action, active = false) => div().id(name).px(4).py(5).rounded(6)
      .cursor_pointer().text_size(12).text_color(active ? t.accent : t.foreground)
      .bg(active ? t.selected : t.raised).hover(s => s.bg(t.hover))
      .on_click((_, cx) => { this.handle.focus(); action(cx); cx.notify(); }).child(text);
    const bar = () => h_flex().items_center().gap(4).flex_shrink_0();
    const panel = v_flex().size_full().min_h(0).p(10).gap(8).bg(t.surface)
      .text_color(t.foreground).text_size(13).id("tasks").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx));
    panel.child(bar().child(div().flex_1().font_semibold().text_size(16).child("Tasks"))
      .child(button("list", "List", () => { this.graph = false; this.reveal(); }, !this.graph))
      .child(button("graph", "Graph", () => { this.graph = true; this.reveal(); }, this.graph))
      .child(button("close", "×", () => this.hide())));
    const session = data?.session || this.pin?.session;
    panel.child(div().truncate().text_color(t.muted)
      .child([id || "No terminal selected", data?.source || this.t?.source, session].filter(Boolean).join("  ·  ")));
    panel.child(bar().child(button("pin", this.pin ? "Unpin" : "Pin", () => this.togglePin(), !!this.pin))
      .child(button("paste", "Paste ID", cx => this.paste(cx)))
      .child(button("refresh", "Refresh", cx => this.sync(cx, true))));
    const turn = data?.turn;
    if (turn) {
      panel.child(bar().child(div().font_semibold().text_color(t.accent).child("Turn · " + turn.status)));
      if (turn.tokens != null)
        panel.child(div().text_size(12).text_color(t.muted).child("Last response · " + turn.tokens + " tokens"));
    }
    panel.child(bar().children(filters.map(f => button(f, f, () => this.selectFilter(f), this.filter === f))));
    if (this.note) panel.child(div().text_color(t.blocked).child(this.note));
    const start = Math.floor(this.at / pageSize) * pageSize;
    const navigation = bar();
    if (this.current >= 0) navigation.child(button("current", "Go to current", () => this.move(this.current)));
    if (start) navigation.child(button("prev", "←", () => this.move(start - 1)));
    if (this.rows.length > pageSize) navigation.child(div().text_color(t.muted)
      .child((start / pageSize + 1) + " / " + Math.ceil(this.rows.length / pageSize)));
    if (start + pageSize < this.rows.length) navigation.child(button("next", "→", () => this.move(start + pageSize)));
    if (this.current >= 0 || this.rows.length > pageSize) panel.child(navigation);
    const list = v_flex().id("steps").flex_1().min_h(0).gap(4).overflow_y_scrollbar()
      .track_scroll(this.scroll).on_scroll_wheel(() => { this.follow = false; });
    this.rows.slice(start, start + pageSize).forEach((r, i) => list.child(this.row(r, start + i, t)));
    const state = this.t?.remote ? "Local terminals only." : this.t?.gone ? messages.disconnected :
      !id ? "Focus a terminal to see its tasks." : !data ? "Reading session…" : messages[data.state];
    if (turn?.events.length) {
      list.child(div().font_semibold().pt(6).child("Recent activity"));
      for (const item of turn.events)
        list.child(div().text_color(t.foreground).child(item));
    }
    if (state) list.child(div().text_color(t.muted).child(state));
    if (data?.reason) list.child(div().text_color(t.muted).child(data.reason));
    if (!state && !this.rows.length && !data?.reason) list.child(div().text_color(t.muted)
      .child(this.filter === "Active" ? "No active tasks." : "No matching plans reported."));
    if (data?.skills?.length) {
      list.child(div().pt(10).font_semibold().child("Session activity"));
      for (const skill of data.skills) list.child(div().text_color(t.muted).child(skill));
    } else if (data && !this.rows.some(r => r.step.skills.length)) {
      list.child(div().pt(10).text_color(t.dim).child("Skill activity unavailable."));
    }
    return panel.child(list);
  }
}
