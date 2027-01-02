import { skills } from '../activity/skills.mjs';

export const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
export const empty = (source, session, state, reason) =>
  ({source, session, state, reason, plans: [], skills: []});

const turnLabels = new Map([
  ['active','Working'], ['waiting','Waiting'], ['ended','Completed'],
  ['cancelled','Cancelled'], ['interrupted','Interrupted'], ['failed','Failed'],
]);

function turnView({status, tokens, events}) {
  const turn = {status:turnLabels.get(status), events:[]};
  if (Number.isSafeInteger(tokens) && tokens >= 0) turn.tokens = tokens;
  const timestamp = events[0]?.timestamp;
  if (typeof timestamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(timestamp)) {
    const date = new Date(timestamp);
    if (Number.isFinite(date.getTime())) turn.latest = date.toTimeString().slice(0,8);
  }
  let wrapper;
  for (const {kind, state, detail} of events.slice(0,5)) {
    if (['Command','File edit','Search','Tool','Response','Skill'].includes(kind) &&
        ['Started','Returned','Ended','Completed','Failed','Declined','Cancelled'].includes(state)) {
      turn.events.push(kind + ' · ' + state);
      // Prefer the command inside a tool wrapper to the wrapper itself.
      if (!turn.preview && detail?.title && kind !== 'Response') {
        if (detail.title === 'functions.exec') wrapper ??= {...detail,state};
        else turn.preview = {...detail,state};
      }
    }
  }
  if (!turn.preview && wrapper) turn.preview = wrapper;
  return turn;
}

// A suffix opts into plan-local links. Earlier references make cycles impossible.
function taskLabel(raw, index) {
  const text = clean(raw).slice(0,2048);
  if (raw !== text) return {text};
  const match = / \[after ([1-9]\d{0,3}(?:, ?[1-9]\d{0,3})*)\]$/.exec(text);
  if (!match) return {text};
  const dependsOn = match[1].split(',').map(Number).sort((a,b)=>a-b);
  if (dependsOn.some((n,i)=>n > index || n === dependsOn[i-1])) return {text};
  return {text:text.slice(0,match.index).trimEnd(),dependsOn};
}

export function view(result) {
  const {source, session, state, reason} = result;
  const output = empty(source, session, state, clean(reason).slice(0, 180));
  output.skills = skills(result.skills);
  if (['codex','pi'].includes(source) && turnLabels.has(result.turn?.status)) output.turn = turnView(result.turn);
  let remaining = 2000;
  for (const {id, outcome, steps} of result.plans ?? []) {
    if (!['active','waiting','finished','incomplete','interrupted','cancelled','failed'].includes(outcome)) continue;
    if (!Array.isArray(steps) || !steps.length) continue;
    if (steps.length > remaining || output.plans.length >= 32) {
      output.reason = 'Plan exceeds the display limit.';
      if (!output.plans.length) output.state = 'unsupported';
      break;
    }
    remaining -= steps.length;
    output.plans.push({id: clean(id).slice(0,128), outcome, steps: steps.map((step,index) => {
      if (!['pending','inProgress','completed','cancelled'].includes(step.status) || typeof step.text !== 'string')
        throw new Error('Unknown step format');
      const label = taskLabel(step.text,index);
      if (source === 'pi') {
        const stage = /^\[([^\[\]]{1,64})\] +(.+)$/u.exec(label.text);
        if (stage && stage[1].trim() && stage[2].trim()) {
          label.stage = stage[1].trim();
          label.text = stage[2];
        }
        if (Number.isSafeInteger(step.todoId) && step.todoId > 0) label.todoId = step.todoId;
      }
      return {...label, status: step.status, skills: skills(step.skills)};
    })});
  }
  return output;
}
