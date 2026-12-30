// خطوة frontend: hash router + the learning loop. No framework, no build step.
const view = document.getElementById('view');
const toastEl = document.getElementById('toast');

const state = { user: null, learn: null, progress: null, session: null };

const SKILL_LABEL = {
  listen: 'سماع', read: 'قراءة', speak: 'كلام', use: 'استخدام',
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
}
async function api(path, opts = {}) {
  const res = await fetch('/api/' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'حصل خطأ');
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- speech ----------
let enVoice = null;
function pickVoice() {
  try {
    const vs = window.speechSynthesis.getVoices() || [];
    enVoice = vs.find((v) => /en[-_]US/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang)) || null;
  } catch { enVoice = null; }
}
if ('speechSynthesis' in window) {
  pickVoice();
  window.speechSynthesis.onvoiceschanged = pickVoice;
}
function speakEnglish(text) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 0.85;
    if (enVoice) u.voice = enVoice;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch { /* no speech engine on this device */ }
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;

// ---------- views ----------
function viewLanding() {
  view.innerHTML = `
    <h1>إنجليزي من الصفر، بالعربي</h1>
    <p class="lede">دروس قصيرة: تسمع الكلمة، تشوفها، تقولها بصوتك، وتستخدمها في جملة.
      والتطبيق بيقرّر الخطوة اللي بعدها على حسب اللي إنت محتاجه، مش قايمة ثابتة.</p>
    <div class="card">
      <h2>دخول</h2>
      <form id="signinForm">
        <div class="field"><label for="email">الإيميل</label>
          <input id="email" type="email" autocomplete="username" required placeholder="name@example.com"></div>
        <div class="field"><label for="password">الباسورد</label>
          <input id="password" type="password" autocomplete="current-password" required></div>
        <p class="err" id="err"></p>
        <button class="btn" type="submit">ادخل</button>
      </form>
      <hr class="sep">
      <p class="muted">ما عندكش حساب؟ <a href="#/signup">اعمل حساب جديد</a></p>
      <p class="muted">عايز تجرّب؟ حساب العرض <bdi><b>demo@khutwa.app</b></bdi> والباسورد <bdi><b>demo1234</b></bdi></p>
    </div>`;

  document.getElementById('signinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const data = await api('signin', { method: 'POST',
        body: { email: e.target.email.value, password: e.target.password.value } });
      state.user = data.user;
      location.hash = '#/learn';
    } catch (err) {
      document.getElementById('err').textContent = err.message;
    } finally { btn.disabled = false; }
  });
}

function viewSignup() {
  view.innerHTML = `
    <h1>حساب جديد</h1>
    <p class="lede">حسابك بيحفظ تقدّمك: كل كلمة وكل مهارة بتفضل معاك.</p>
    <div class="card">
      <form id="signupForm">
        <div class="field"><label for="name">اسمك</label><input id="name" required autocomplete="name"></div>
        <div class="field"><label for="email">الإيميل</label><input id="email" type="email" required autocomplete="username"></div>
        <div class="field"><label for="password">الباسورد (٨ حروف على الأقل)</label>
          <input id="password" type="password" minlength="8" required autocomplete="new-password"></div>
        <p class="err" id="err"></p>
        <button class="btn" type="submit">اعمل الحساب</button>
      </form>
      <hr class="sep">
      <p class="muted">عندك حساب؟ <a href="#/">ادخل من هنا</a></p>
    </div>`;

  document.getElementById('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const data = await api('signup', { method: 'POST',
        body: { name: e.target.name.value, email: e.target.email.value, password: e.target.password.value } });
      state.user = data.user;
      location.hash = '#/learn';
    } catch (err) {
      document.getElementById('err').textContent = err.message;
    } finally { btn.disabled = false; }
  });
}

async function viewLearn() {
  view.innerHTML = `<div class="loading">بنجهّز دروسك…</div>`;
  const data = await api('state');
  state.learn = data;
  const accuracy = data.totals.attempts ? Math.round((data.totals.correct / data.totals.attempts) * 100) : 0;

  const lessons = data.lessons.map((l) => {
    const pct = Math.round((l.done / l.total) * 100);
    return `
      <div class="lesson ${l.unlocked ? '' : 'locked'}">
        <div class="no">${l.id}</div>
        <div class="info">
          <b>${esc(l.title)}</b>
          <span class="muted">${esc(l.goal)}</span>
          <div class="bar"><i style="width:${pct}%"></i></div>
          <span class="muted">${l.done} من ${l.total} كلمات اتقنتها</span>
        </div>
        ${l.unlocked ? `<span class="badge ${l.done === l.total ? 'ok' : ''}">${pct}%</span>` : `<span class="badge bad">مقفول</span>`}
      </div>`;
  }).join('');

  view.innerHTML = `
    <h1>أهلاً ${esc(state.user.name)}</h1>
    <p class="lede">جلسة قصيرة كل يوم أحسن من ساعة مرة في الأسبوع.</p>
    <div class="card">
      <div class="stat">
        <div><b>${data.streak}</b><span>يوم متتابع</span></div>
        <div><b>${data.totals.attempts}</b><span>محاولة</span></div>
        <div><b>${accuracy}%</b><span>نسبة الصح</span></div>
      </div>
    </div>
    <div class="card">
      <h2>دروسك</h2>
      ${lessons}
    </div>
    <button class="btn gold bigbtn" id="start">ابدأ جلسة</button>
    <div class="row" style="margin-top:10px">
      <a class="btn ghost" href="#/progress">شوف تقدّمك</a>
      <button class="btn ghost" id="signout">خروج</button>
    </div>`;

  document.getElementById('start').addEventListener('click', () => { location.hash = '#/session'; });
  document.getElementById('signout').addEventListener('click', async () => {
    await api('signout', { method: 'POST' });
    state.user = null;
    location.hash = '#/';
  });
}

// ---------- the learning loop ----------
async function viewSession() {
  if (!state.session) state.session = { asked: 0, correct: 0, item: null, feedback: null, busy: false };
  const s = state.session;
  if (!s.item) {
    view.innerHTML = `<div class="loading">بنجهّز أول سؤال…</div>`;
    try {
      const data = await api('next', { method: 'POST' });
      s.item = data.item;
      s.shownAt = Date.now();
    } catch (err) {
      view.innerHTML = `<div class="card"><h2>مش قادر أبدأ</h2><p class="muted">${esc(err.message)}</p>
        <a class="btn ghost" href="#/learn">رجوع</a></div>`;
      return;
    }
  }
  renderQuestion();
}

function questionBody(item) {
  if (item.skill === 'listen') {
    return `
      <div class="prompt">
        <div class="ask">${esc(item.prompt)}</div>
        <button class="btn ghost bigbtn" id="play">اسمع الكلمة</button>
        <div class="say" style="margin-top:8px">دوس على الزرار وتسمع الكلمة بالإنجليزي</div>
      </div>
      <div class="choices" id="choices">
        ${item.choices.map((c) => `<button class="choice" data-v="${esc(c.value)}">${esc(c.label)}</button>`).join('')}
      </div>`;
  }
  if (item.skill === 'read') {
    return `
      <div class="prompt">
        <div class="ask">${esc(item.prompt)}</div>
        <div class="en">${esc(item.word)}</div>
        <div class="say">تنطق: ${esc(item.say || '')}</div>
      </div>
      <div class="choices" id="choices">
        ${item.choices.map((c) => `<button class="choice" data-v="${esc(c.value)}">${esc(c.label)}</button>`).join('')}
      </div>`;
  }
  if (item.skill === 'speak') {
    const mic = SR
      ? `<button class="mic" id="mic" aria-label="اتكلم"><svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true" focusable="false"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z" fill="currentColor"/><path d="M6.5 11.5a5.5 5.5 0 0 0 11 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 17.5V21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
         <div class="say">دوس على الميكروفون وقول الكلمة</div>
         <p class="heard" id="heard"></p>`
      : `<button class="btn ghost bigbtn" id="selfCheck">قلتها بصوت عالي</button>
         <div class="say">المتصفح ده مش بيسجّل الصوت، فإنت اللي تأكّد إنك قلتها</div>`;
    return `
      <div class="prompt">
        <div class="ask">${esc(item.prompt)}</div>
        <div class="en" style="font-size:26px">${esc(item.ar)}</div>
        <div class="say">يعني: ${esc(item.word)}</div>
      </div>
      ${mic}
      <div class="actions"><button class="btn ghost" id="hear">اسمعها الأول</button></div>`;
  }
  return `
    <div class="prompt">
      <div class="ask">${esc(item.prompt)}</div>
      <div class="sent">${esc(item.sentence)}</div>
      <div class="say">${esc(item.hintAr || '')}</div>
    </div>
    <div class="choices" id="choices">
      ${item.choices.map((c) => `<button class="choice" data-v="${esc(c.value)}">${esc(c.label)}</button>`).join('')}
    </div>`;
}

function renderQuestion() {
  const s = state.session;
  const item = s.item;
  const pct = Math.min(100, Math.round((s.asked / 10) * 100));

  view.innerHTML = `
    <div class="practice">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <a class="btn ghost small" href="#/learn">رجوع</a>
        <span class="pill">${s.correct} صح من ${s.asked}</span>
      </div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <span class="skill">${SKILL_LABEL[item.skill] || ''}</span>
      ${questionBody(item)}
      <p class="feedback" id="fb"></p>
      <div class="actions">
        <button class="btn ghost small" id="end">خلّص الجلسة</button>
      </div>
    </div>`;

  document.getElementById('end').addEventListener('click', finishSession);

  const play = document.getElementById('play');
  if (play) {
    play.addEventListener('click', () => speakEnglish(item.audio || item.word));
    setTimeout(() => speakEnglish(item.audio || item.word), 350);
  }
  const hear = document.getElementById('hear');
  if (hear) hear.addEventListener('click', () => speakEnglish(item.word));

  const choices = document.getElementById('choices');
  if (choices) {
    choices.addEventListener('click', async (e) => {
      const btn = e.target.closest('.choice');
      if (!btn || s.busy) return;
      s.busy = true;
      await submit({ choice: btn.dataset.v }, btn);
    });
  }

  const mic = document.getElementById('mic');
  if (mic) {
    mic.addEventListener('click', () => {
      if (s.busy) return;
      let rec;
      try { rec = new SR(); } catch { toast('الميكروفون مش شغال هنا'); return; }
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 3;
      mic.classList.add('on');
      document.getElementById('heard').textContent = 'بتسمعك…';
      rec.onresult = async (ev) => {
        mic.classList.remove('on');
        const said = ev.results[0][0].transcript || '';
        document.getElementById('heard').textContent = 'سمعتك: ' + said;
        s.busy = true;
        await submit({ transcript: said });
      };
      rec.onerror = () => {
        mic.classList.remove('on');
        document.getElementById('heard').textContent = 'مقدرتش أسمعك، جرّب تاني أو دوس «قلتها».';
      };
      rec.onend = () => mic.classList.remove('on');
      try { rec.start(); } catch { mic.classList.remove('on'); }
    });
  }

  const selfCheck = document.getElementById('selfCheck');
  if (selfCheck) {
    selfCheck.addEventListener('click', async () => {
      if (s.busy) return;
      s.busy = true;
      await submit({ transcript: '', selfCheck: true });
    });
  }
}

async function submit(payload, btn) {
  const s = state.session;
  const item = s.item;
  const body = { itemId: item.id, latencyMs: Date.now() - (s.shownAt || Date.now()), ...payload };
  try {
    const data = await api('answer', { method: 'POST', body });
    s.asked += 1;
    if (data.correct) s.correct += 1;

    if (btn) btn.classList.add(data.correct ? 'ok' : 'bad');
    if (!data.correct && item.skill !== 'speak') {
      const right = Array.from(document.querySelectorAll('.choice')).find((b) => b.dataset.v === item.choices.find((c) => c.label === data.meaning)?.value);
      if (right) right.classList.add('ok');
    }
    const fb = document.getElementById('fb');
    if (fb) {
      fb.className = 'feedback ' + (data.correct ? 'ok' : 'bad');
      fb.textContent = data.correct
        ? `صح — ${data.expected} يعني «${data.meaning}»`
        : `لأ — الصح ${data.expected} يعني «${data.meaning}»${data.heard ? ' (سمعتك: ' + data.heard + ')' : ''}`;
    }
    speakEnglish(data.expected);

    setTimeout(() => {
      s.item = data.next;
      s.busy = false;
      s.shownAt = Date.now();
      if (s.asked >= 10) finishSession();
      else renderQuestion();
    }, data.correct ? 1100 : 1900);
  } catch (err) {
    s.busy = false;
    toast(err.message);
  }
}

async function finishSession() {
  const s = state.session;
  if (!s || s.done) return;
  s.done = true;
  let session = { total: s.asked, correct: s.correct, score: s.asked ? Math.round((s.correct / s.asked) * 100) : 0 };
  try {
    const data = await api('finish', { method: 'POST' });
    session = data.session;
  } catch { /* keep local numbers if the call fails */ }
  const word = session.score >= 80 ? 'شغل حلو!' : session.score >= 50 ? 'كويس، وكمّل' : 'بداية، وكل مرة أحسن';
  view.innerHTML = `
    <div class="practice">
      <div class="card" style="text-align:center">
        <h1 style="margin:8px 0 4px">${word}</h1>
        <p class="muted">${session.correct} صح من ${session.total} في الجلسة دي</p>
      </div>
      <a class="btn" href="#/progress">شوف بقى إنت بتعرف تعمل إيه</a>
      <p style="margin-top:10px"><button class="btn gold bigbtn" id="again">جلسة تانية</button></p>
    </div>`;
  state.session = null;
  document.getElementById('again').addEventListener('click', () => { location.hash = '#/session'; });
}

// ---------- progress in plain Arabic ----------
async function viewProgress() {
  view.innerHTML = `<div class="loading">بنجيب تقدّمك…</div>`;
  const d = await api('progress');
  state.progress = d;

  const canDo = d.canDo.map((c) => `
    <div class="cando ${c.can ? 'done' : ''}">
      <div class="tick">${c.can ? '✓' : c.done}</div>
      <div>
        <b>${esc(c.title)}</b>
        <span class="muted">${c.can ? 'بتعرف: ' + esc(c.goal) : (c.closeTo ? 'قربت: ' + esc(c.goal) : 'لسه: ' + esc(c.goal))}</span>
      </div>
    </div>`).join('');

  const skills = Object.entries(d.bySkill).map(([k, v]) => `
    <div class="skillrow">
      <span>${SKILL_LABEL[k] || k}</span>
      <span class="muted">${v.attempts} محاولة · ${v.attempts ? Math.round((v.correct / v.attempts) * 100) : 0}% صح</span>
    </div>`).join('');

  const sessions = d.sessions.length
    ? d.sessions.map((s) => `
        <div class="sess">
          <span>${new Date(s.endedAt).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' })}</span>
          <span class="muted">${s.correct}/${s.total}</span>
          <span class="badge ${s.score >= 60 ? 'ok' : 'bad'}">${s.score}%</span>
        </div>`).join('')
    : `<div class="empty">لسه مفيش جلسات. أول جلسة هتبان هنا.</div>`;

  view.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <a class="btn ghost small" href="#/learn">رجوع</a>
      <a class="btn gold small" href="#/session">جلسة دلوقتي</a>
    </div>
    <h1>إنت بتعرف تعمل إيه</h1>
    <p class="lede">ده مش نسبة — دي حاجات تقدر تقولها بالإنجليزي دلوقتي.</p>
    <div class="card">${canDo}</div>
    <div class="card">
      <h2>المهارات</h2>
      ${skills}
    </div>
    <div class="card">
      <h2>آخر الجلسات</h2>
      ${sessions}
    </div>`;
}

// ---------- router ----------
async function route() {
  const hash = location.hash || '#/';
  try {
    if (!state.user) {
      const me = await fetch('/api/me', { credentials: 'same-origin' });
      if (me.ok) state.user = (await me.json()).user;
    }
    if (hash === '#/' || hash === '') return viewLanding();
    if (hash === '#/signup') return viewSignup();
    if (!state.user) { location.hash = '#/'; return; }
    if (hash === '#/learn') { state.session = null; return viewLearn(); }
    if (hash === '#/session') { state.session = null; return viewSession(); }
    if (hash === '#/progress') return viewProgress();
    return viewLanding();
  } catch (err) {
    if (err.status === 401) { state.user = null; location.hash = '#/'; return; }
    view.innerHTML = `<div class="card"><h2>حصل خطأ</h2><p class="muted">${esc(err.message)}</p>
      <a class="btn ghost" href="#/learn">جرّب تاني</a></div>`;
  }
}

window.addEventListener('hashchange', route);
route();

// PWA: installable app shell for خطوة.
let INSTALL_PROMPT = null;
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  INSTALL_PROMPT = e;
  const host = document.querySelector('.top') || document.body;
  if (!document.querySelector('#pwaInstall')) {
    const b = document.createElement('button');
    b.id = 'pwaInstall';
    b.type = 'button';
    b.textContent = 'تثبيت';
    b.style.cssText = 'margin-inline-start:8px;min-height:36px;padding:6px 12px;border-radius:10px;border:1px solid #6d1f2c;background:transparent;color:#6d1f2c;font:inherit;font-size:14px;cursor:pointer';
    b.addEventListener('click', async () => {
      if (!INSTALL_PROMPT) return;
      INSTALL_PROMPT.prompt();
      await INSTALL_PROMPT.userChoice.catch(() => null);
      INSTALL_PROMPT = null;
      b.remove();
    });
    host.appendChild(b);
  }
});
window.addEventListener('appinstalled', () => {
  INSTALL_PROMPT = null;
  const b = document.querySelector('#pwaInstall');
  if (b) b.remove();
});
window.addEventListener('offline', () => {
  if (document.querySelector('#offlineBar')) return;
  const bar = document.createElement('div');
  bar.id = 'offlineBar';
  bar.textContent = 'إنت مش متصل — الصفحات اللي فتحتها قبل كده شغالة، والتسجيل محتاج نت.';
  bar.style.cssText = 'position:sticky;top:0;z-index:50;background:#fbf3e0;color:#6d5423;border-bottom:1px solid #e2cfa7;padding:8px 14px;font-size:14px;text-align:center';
  document.body.prepend(bar);
});
window.addEventListener('online', () => {
  const bar = document.querySelector('#offlineBar');
  if (bar) bar.remove();
});
