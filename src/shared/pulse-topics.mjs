/** Reader topics group publisher tags; original category identities remain URL scopes. */
export const PULSE_TOPICS = Object.freeze([
  'Applications', 'Cloud', 'Databases', 'Guidance', 'Mobility', 'Networks',
  'Operating systems', 'Tools', 'Control Atlas',
]);

export function pulseTopicFor(tags, { category = '', product = false } = {}) {
  if (product || category === 'Control Atlas') return 'Control Atlas';
  const text = [...(tags || []), category].join(';').toLowerCase();
  if (/database/.test(text)) return 'Databases';
  if (/mobility|smartphone|mobile/.test(text)) return 'Mobility';
  if (/cloud/.test(text)) return 'Cloud';
  if (/operating system|mac ?os|windows|unix|linux|mainframe|virtualization/.test(text)) return 'Operating systems';
  if (/network|perimeter|wireless|telecommunication/.test(text)) return 'Networks';
  if (/application|web server|browser|container|endpoint/.test(text)) return 'Applications';
  if (/automation|ansible|scap|group policy/.test(text)) return 'Tools';
  return 'Guidance';
}

export function pulseEventTopic(event) {
  if (!event) return 'Guidance';
  return PULSE_TOPICS.includes(event.topic) ? event.topic : pulseTopicFor([], {
    category: event.category, product: event.subject?.kind === 'product',
  });
}

export function pulseLegacyScopeLabel(category) {
  return ({
    'Operating System': 'Operating system', 'Operating Systems': 'Operating systems',
    'Application Security': 'Application security', 'Network Infrastructure': 'Network infrastructure',
    'Network/Perimeter/Wireless': 'Perimeter & wireless',
    'DoD Cloud Computing Security (DCCS)': 'Defense cloud', 'Cloud Security': 'Cloud security',
    'Endpoint Security Solutions (ESS)': 'Endpoint security', 'DoD': 'Defense guidance',
  })[category] || category;
}
