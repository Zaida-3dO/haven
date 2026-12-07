/**
 * The guide's search: what a person types is a question, not a keyword list.
 *
 * "how do I pay the water bill", "lights won't work" and "what is the NAS" are
 * how a non-technical reader asks, and a search that wants every typed word to
 * appear somewhere returns nothing for all three. So the question is boiled down
 * first (the little words dropped, the endings trimmed), each page is scored by
 * how many of the remaining words it holds, a hit in the title counts before a
 * hit anywhere else, and a page that holds only some of the words is still shown
 * when nothing holds them all. The glossary is searched too, so "what is the
 * NAS" shows what it means before it shows any page.
 *
 * Pure: no DOM, no fetch.
 */

/** Words that say how a question is asked, not what it is about. */
const STOP_WORDS = new Set(
  (
    'a an the i me my we our you your is are am was were be do does did how what where when why ' +
    'which who can could should would will to of for on in at it its this that these those and or ' +
    'not no dont doesnt wont isnt cant arent please help need needs get gets got use using go goes ' +
    'work works working pay paying bill'
  ).split(' ')
);

/** `won't` and `won’t` are the same word, and neither needs its apostrophe. */
const squash = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/['’]/g, '');

const tokensOf = (text) =>
  squash(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** A light trim of the ending: lights → light, leaking → leak, bills → bill. */
export function stem(word) {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && /(ss|sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  return w.length >= 3 || w === word ? w : word;
}

/**
 * The words worth looking for in a question. When every word is a little one
 * ("bills", "work"), they are all kept: that is what was asked for.
 */
export function queryWords(query) {
  const all = tokensOf(query);
  const kept = all.filter((w) => !STOP_WORDS.has(w));
  // Only little words: what was asked for, but a one- or two-letter word is not a search.
  const words = kept.length ? kept : all.filter((w) => w.length >= 3);
  return [...new Set(words.map(stem))];
}

/** Whether one wanted word starts any of the page's words. */
const holds = (tokens, word) => tokens.some((t) => t.startsWith(word));

function nodeText(model, node) {
  return {
    title: tokensOf(node.title),
    rest: tokensOf(
      [
        node.subtitle,
        node.provider,
        ...(node.keywords ?? []),
        ...model
          .breadcrumbs(node.path)
          .slice(1)
          .map((c) => c.title),
      ]
        .filter(Boolean)
        .join(' ')
    ),
  };
}

/**
 * Pages worth showing, best first: most words held, then most of them in the
 * title, then a title that starts with the first word, then tree order.
 */
export function searchGuide(model, query) {
  const words = queryWords(query);
  if (!words.length) return [];

  const scored = [];
  for (const [order, node] of model.allNodes().entries()) {
    if (node === model.root) continue;
    const { title, rest } = nodeText(model, node);
    const inTitle = words.filter((w) => holds(title, w)).length;
    const matched = words.filter((w) => holds(title, w) || holds(rest, w)).length;
    if (!matched) continue;
    const starts = String(node.title).toLowerCase().startsWith(words[0]) ? 1 : 0;
    scored.push({ node, matched, inTitle, starts, order });
  }

  // Most of the question held, but never nothing when some of it was.
  const needed = Math.ceil(words.length / 2);
  const enough = scored.filter((s) => s.matched >= needed);
  return (enough.length ? enough : scored)
    .sort(
      (a, b) =>
        b.matched - a.matched || b.inTitle - a.inTitle || b.starts - a.starts || a.order - b.order
    )
    .map((s) => s.node);
}

/** Whether a wanted word is one of the term's own words, not only the start of one. */
const isWholeWord = (tokens, word) => tokens.some((t) => t === word || stem(t) === word);

/**
 * Glossary entries the question is about, the term itself first. `strong` are
 * entries whose term is a whole word of the question ("what is the NAS"): their
 * meaning leads the results. `weak` hold only the start of a word or a word
 * of the meaning ("day" in "Daytime stage"): they follow the pages, so a weak
 * word never outranks the page that was really asked for.
 */
export function glossaryHits(model, query) {
  const words = queryWords(query);
  const entries = model.root?.glossary ?? [];
  if (!words.length || !entries.length) return { strong: [], weak: [] };

  const scored = [];
  for (const [order, entry] of entries.entries()) {
    const term = tokensOf(entry.term);
    const means = tokensOf(entry.means);
    const inTerm = words.filter((w) => holds(term, w)).length;
    const matched = words.filter((w) => holds(term, w) || holds(means, w)).length;
    // A glossary line is short: a hit in the term counts, and a question of
    // several words counts when most of it is in the meaning.
    if (!inTerm && (words.length < 2 || matched < Math.ceil(words.length / 2))) continue;
    const whole = words.some((w) => isWholeWord(term, w));
    scored.push({ entry, inTerm, matched, order, whole });
  }
  const sorted = scored.sort(
    (a, b) => b.inTerm - a.inTerm || b.matched - a.matched || a.order - b.order
  );
  return {
    strong: sorted.filter((s) => s.whole).map((s) => s.entry),
    weak: sorted.filter((s) => !s.whole).map((s) => s.entry),
  };
}

/** Every glossary entry the question is about, the strong ones first. */
export function searchGlossary(model, query) {
  const { strong, weak } = glossaryHits(model, query);
  return [...strong, ...weak];
}
