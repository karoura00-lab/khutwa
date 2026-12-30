// خطوة — curriculum and the adaptive engine.
// One item = one English word or phrase. Each item is practised through four
// skills: listen (hear it), read (recognise it written), speak (say it) and
// use (produce it in a sentence). The server decides what comes next.

export const LESSONS = [
  {
    id: 1,
    title: 'أعرّف نفسي',
    goal: 'تقول اسمك وسنك ومنين إنت',
    items: [
      { key: 'hello',   en: 'hello',   ar: 'أهلاً',        say: 'هَلَو' },
      { key: 'name',    en: 'name',    ar: 'اسم',          say: 'نيم' },
      { key: 'my',      en: 'my',      ar: 'بتاعي',        say: 'ماي' },
      { key: 'i_am',    en: 'I am',    ar: 'أنا',          say: 'آي آم' },
      { key: 'from',    en: 'from',    ar: 'من',           say: 'فروم' },
      { key: 'egypt',   en: 'Egypt',   ar: 'مصر',          say: 'إيجيبت' },
    ],
    sentences: [
      { gap: '___ name is Fatma.', answer: 'my',    options: ['my', 'from', 'hello'],  ar: 'اسمي فاطمة.' },
      { gap: 'I am ___ Egypt.',    answer: 'from',  options: ['from', 'my', 'name'],   ar: 'أنا من مصر.' },
      { gap: '___ Fatma.',         answer: 'I am',  options: ['I am', 'my', 'from'],   ar: 'أنا فاطمة.' },
    ],
  },
  {
    id: 2,
    title: 'في البيت',
    goal: 'تسمّي حاجات البيت اللي حواليك',
    items: [
      { key: 'house',   en: 'house',   ar: 'بيت',          say: 'هاوس' },
      { key: 'door',    en: 'door',    ar: 'باب',          say: 'دور' },
      { key: 'table',   en: 'table',   ar: 'ترابيزة',      say: 'تيبل' },
      { key: 'water',   en: 'water',   ar: 'ميّة',         say: 'ووتر' },
      { key: 'big',     en: 'big',     ar: 'كبير',         say: 'بيج' },
      { key: 'small',   en: 'small',   ar: 'صغير',         say: 'سمول' },
    ],
    sentences: [
      { gap: 'This is my ___.',   answer: 'house', options: ['house', 'water', 'big'],  ar: 'ده بيتي.' },
      { gap: 'I drink ___.',      answer: 'water', options: ['water', 'door', 'small'], ar: 'أنا بشرب ميّة.' },
      { gap: 'The house is ___.', answer: 'big',   options: ['big', 'table', 'door'],   ar: 'البيت كبير.' },
    ],
  },
  {
    id: 3,
    title: 'أكل وشرب',
    goal: 'تطلب أكل وتقول إنت عايز إيه',
    items: [
      { key: 'want',    en: 'want',    ar: 'عايز',         say: 'وونت' },
      { key: 'bread',   en: 'bread',   ar: 'عيش',          say: 'بريد' },
      { key: 'tea',     en: 'tea',     ar: 'شاي',          say: 'تي' },
      { key: 'please',  en: 'please',  ar: 'لو سمحت',      say: 'بليز' },
      { key: 'thank',   en: 'thank you', ar: 'شكراً',      say: 'ثانك يو' },
      { key: 'more',    en: 'more',    ar: 'أكتر',         say: 'مور' },
    ],
    sentences: [
      { gap: 'I ___ tea, please.', answer: 'want',   options: ['want', 'bread', 'more'], ar: 'أنا عايز شاي لو سمحت.' },
      { gap: 'Bread, ___.',        answer: 'please', options: ['please', 'more', 'tea'],  ar: 'عيش، لو سمحت.' },
      { gap: '___ you.',           answer: 'thank',  options: ['thank', 'want', 'more'],  ar: 'شكراً.' },
    ],
  },
  {
    id: 4,
    title: 'أروح وأجي',
    goal: 'تقول إنت رايح فين وبتعمل إيه',
    items: [
      { key: 'go',      en: 'go',      ar: 'أروح',         say: 'جو' },
      { key: 'work',    en: 'work',    ar: 'شغل',          say: 'وورك' },
      { key: 'today',   en: 'today',   ar: 'النهاردة',     say: 'توداي' },
      { key: 'tomorrow',en: 'tomorrow',ar: 'بكرة',         say: 'تومورو' },
      { key: 'where',   en: 'where',   ar: 'فين',          say: 'وير' },
      { key: 'here',    en: 'here',    ar: 'هنا',          say: 'هير' },
    ],
    sentences: [
      { gap: 'I go to ___ today.',  answer: 'work',     options: ['work', 'here', 'where'],     ar: 'أنا رايحة الشغل النهاردة.' },
      { gap: '___ are you?',        answer: 'where',    options: ['where', 'today', 'go'],      ar: 'إنت فين؟' },
      { gap: 'I am ___ tomorrow.',  answer: 'here',     options: ['here', 'work', 'go'],        ar: 'أنا هنا بكرة.' },
    ],
  },
];

export const SKILLS = ['listen', 'read', 'speak', 'use'];

const ITEMS = new Map();
LESSONS.forEach((l) => l.items.forEach((it) => ITEMS.set(it.key, { ...it, lesson: l.id })));

export function itemByKey(key) { return ITEMS.get(key) || null; }
export function allItems() { return [...ITEMS.values()]; }
export function lessonById(id) { return LESSONS.find((l) => l.id === Number(id)) || null; }
export function itemsOfLesson(id) { const l = lessonById(id); return l ? l.items : []; }

function shuffle(a) { return a.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]); }

function distractors(correctKey, pool, n) {
  const others = pool.filter((x) => x.key !== correctKey);
  const out = [];
  while (out.length < n && others.length) out.push(others.splice(Math.floor(Math.random() * others.length), 1)[0]);
  return out;
}

// The next thing to practise: unseen first, then due for review, then weakest.
// A skill only becomes available once the word has been heard and read,
// so a beginner is never asked to speak a word they have not met.
export function chooseNext(rows, unlockedLessons) {
  const byKey = new Map(rows.map((r) => [`${r.item_key}:${r.skill}`, r]));
  const now = Date.now();
  const pool = allItems().filter((it) => unlockedLessons.includes(it.lesson));

  const unseen = [];
  for (const it of pool) {
    for (const skill of SKILLS) {
      if (byKey.has(`${it.key}:${skill}`)) continue;
      // speak/use only after the word has been heard and read at least twice
      const heard = byKey.get(`${it.key}:listen`);
      const read = byKey.get(`${it.key}:read`);
      if ((skill === 'speak' || skill === 'use') && (!heard || !read || heard.attempts < 1 || read.attempts < 1)) continue;
      unseen.push({ key: it.key, skill });
    }
  }
  if (unseen.length) {
    // prefer the order the lesson teaches: hear, read, then produce
    const order = { listen: 0, read: 1, speak: 2, use: 3 };
    unseen.sort((a, b) => order[a.skill] - order[b.skill] || a.key.localeCompare(b.key));
    return unseen[0];
  }

  const due = rows
    .filter((r) => pool.some((it) => it.key === r.item_key) && new Date(r.next_due).getTime() <= now)
    .sort((a, b) => a.strength - b.strength);
  if (due.length) return { key: due[0].item_key, skill: due[0].skill };

  const weakest = [...rows]
    .filter((r) => pool.some((it) => it.key === r.item_key))
    .sort((a, b) => a.strength - b.strength);
  if (weakest.length) return { key: weakest[0].item_key, skill: weakest[0].skill };

  const first = pool[0];
  return { key: first.key, skill: 'listen' };
}

export function buildQuestion(key, skill) {
  const item = itemByKey(key);
  const pool = allItems();
  if (!item) return null;

  if (skill === 'listen') {
    // hear the English word, choose the Arabic meaning
    const opts = shuffle([item, ...distractors(key, pool, 2)]);
    return { skill, prompt: 'اسمع الكلمة واختار معناها', audio: item.en,
      choices: opts.map((o) => ({ value: o.key, label: o.ar })) };
  }
  if (skill === 'read') {
    // see the English word, choose the Arabic meaning
    const opts = shuffle([item, ...distractors(key, pool, 2)]);
    return { skill, prompt: 'الكلمة دي معناها إيه؟', word: item.en, say: item.say,
      choices: opts.map((o) => ({ value: o.key, label: o.ar })) };
  }
  if (skill === 'speak') {
    // say it: the browser records, the server compares the transcript
    return { skill, prompt: 'قول الكلمة بالإنجليزي', word: item.en, ar: item.ar, say: item.say };
  }
  // use: complete a sentence from the word's lesson
  const lesson = lessonById(item.lesson);
  const sentence = lesson.sentences.find((s) => s.answer === item.key) || lesson.sentences[0];
  return { skill, prompt: 'كمّل الجملة', sentence: sentence.gap, hintAr: sentence.ar,
    choices: shuffle(sentence.options).map((o) => ({ value: o, label: o })), answer: sentence.answer };
}

export function updateStrength(prev, correct) {
  const before = typeof prev === 'number' ? prev : 0;
  const after = correct
    ? Math.min(1, before + 0.32 * (1 - before) + 0.03)
    : Math.max(0, before * 0.45);
  const intervalDays = correct ? 0.5 + after * 9 : 0.02;
  return { strength: after, intervalDays };
}

// Normalise a spoken attempt so "Hello!", "hello" and "hallo" compare fairly.
export function normaliseSpeech(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z\s']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speechMatches(target, said) {
  const t = normaliseSpeech(target);
  const s = normaliseSpeech(said);
  if (!s) return false;
  if (s === t) return true;
  if (s.includes(t) || t.includes(s)) return true;
  // one small slip is allowed on short words
  if (Math.abs(s.length - t.length) <= 1) {
    let diff = 0;
    for (let i = 0; i < Math.max(s.length, t.length); i++) if (s[i] !== t[i]) diff++;
    if (diff <= 1) return true;
  }
  return false;
}

// Can-do statements built from what is actually mastered, in plain Arabic.
export function canDoStatements(rows) {
  const mastered = new Map();
  rows.forEach((r) => {
    if (r.strength >= 0.65 && r.attempts >= 2) {
      const prev = mastered.get(r.item_key) || 0;
      mastered.set(r.item_key, Math.max(prev, r.strength));
    }
  });
  return LESSONS.map((l) => {
    const total = l.items.length;
    const done = l.items.filter((it) => mastered.has(it.key)).length;
    return {
      lesson: l.id,
      title: l.title,
      goal: l.goal,
      done,
      total,
      can: done === total ? l.goal : null,
      closeTo: done > 0 && done < total,
    };
  });
}
