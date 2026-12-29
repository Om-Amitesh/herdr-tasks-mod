import { skills } from '../activity/skills.mjs';

export const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
export const empty = (source, session, state, reason) =>
  ({source, session, state, reason, plans: [], skills: []});

export function view(result) {
  const {source, session, state, reason} = result;
  const output = empty(source, session, state, clean(reason).slice(0, 180));
  output.skills = skills(result.skills);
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
    output.plans.push({id: clean(id).slice(0,128), outcome, steps: steps.map(step => {
      if (!['pending','inProgress','completed','cancelled'].includes(step.status) || typeof step.text !== 'string')
        throw new Error('Unknown step format');
      return {text: clean(step.text).slice(0,2048), status: step.status, skills: skills(step.skills)};
    })});
  }
  return output;
}
