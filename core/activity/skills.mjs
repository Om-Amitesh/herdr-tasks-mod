// Keep display metadata only. A tool argument is never a step identifier.
export function skills(events) {
  if (!Array.isArray(events)) return [];
  return events.slice(-32).flatMap(event =>
    typeof event?.name === 'string' && /^[\p{L}\p{N}_.:/-]{1,120}$/u.test(event.name)
      && ['loaded','invoked'].includes(event.action)
      ? [{name: event.name, action: event.action}] : []);
}
