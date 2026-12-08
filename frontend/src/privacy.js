// Only this allowlisted shape is sent for external analysis. The alias table stays in the tab.

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A name inside the text is replaced only when it stands on its own: nothing word-like right
// before it, and after it either nothing word-like or a particle / vocative / honorific that is
// itself followed by a non-letter ("서준아", "태오가", "하은님", "도현이랑", "담이", "찬이는",
// "다올이로"). Words that merely contain a name ("개별", "자료지원", "유리한", "별로") stay as they
// are. A bare "로" never counts (it would turn "별로" into a name); "이로" does.
const SUFFIX = '(?:이(?:랑|한테|에게|가|는|도|를|의|야|요|로|만)?|랑|한테|에게|께서|께|아|야|가|은|는|을|를|도|만|의|와|과|요|님|씨)?';
const LETTER = '[\\p{L}\\p{N}]';

function namePattern(names) {
  const usable = names.filter(n => n && n.trim()).sort((a, b) => b.length - a.length);
  if (!usable.length) return null;
  return new RegExp(`(?<!${LETTER})(${usable.map(escape).join('|')})(?=${SUFFIX}(?!${LETTER}))`, 'gu');
}

/** Replace names in one text. Returns the text and which names were replaced (for the preview). */
export function maskNames(text, aliases, pattern = namePattern([...aliases.keys()])) {
  const hits = [];
  const masked = pattern ? text.replace(pattern, name => { hits.push(name); return aliases.get(name); }) : text;
  return {text: masked, hits};
}

function scrub(text) {
  return text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[이메일]')
             .replace(/01[016789][- .]?\d{3,4}[- .]?\d{4}/g, '[전화번호]');
}

export function speakerAliases(messages) {
  return new Map([...new Set(messages.map(m => m.speaker))].map((name, i) => [name, '참여자' + (i + 1)]));
}

export function prepareTransfer(messages, edits = {}) {
  const aliases = speakerAliases(messages);
  const pattern = namePattern([...aliases.keys()]);
  return messages.map(({id, speaker, content, timestamp}) => {
    const text = scrub(maskNames(content, aliases, pattern).text);
    return {id, speaker: aliases.get(speaker), content: edits[id] ?? text, timestamp: timestamp || null};
  });
}

/** For the transfer preview only (never sent): message id -> names replaced in its text. */
export function transferHits(messages) {
  const aliases = speakerAliases(messages);
  const pattern = namePattern([...aliases.keys()]);
  const out = {};
  for (const m of messages) {
    const {hits} = maskNames(m.content, aliases, pattern);
    if (hits.length) out[m.id] = hits.map(name => `${name} → ${aliases.get(name)}`);
  }
  return out;
}

/** Turn "참여자N" back into real names in every text the AI returned (shown to people, saved in plans). */
export function restoreNames(result, realByAlias) {
  if (!result) return result;
  const fix = value => typeof value === 'string'
    ? value.replace(/참여자\s?(\d+)/g, (whole, n) => realByAlias.get('참여자' + n) ?? whole)
    : value;
  const fields = ['title', 'assignee_name', 'deliverable', 'evidence_summary', 'review_question', 'change_note'];
  return {
    ...result,
    tasks: (result.tasks || []).map(t => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, fields.includes(k) ? fix(v) : v]))),
    classifications: (result.classifications || []).map(c => ({...c, reason: fix(c.reason)})),
    notes: (result.notes || []).map(fix),
  };
}
