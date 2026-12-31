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
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function num(n) {
  return String(n == null ? '' : n).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);
}

// ---------- أصوات قصيرة، ملفات جوّه التطبيق ----------
const sfxOn = () => { try { return localStorage.getItem('khu_sfx') !== '0'; } catch { return true; } };
function playSfx(name) {
  if (!sfxOn()) return;
  try {
    const a = new Audio(`/sfx/${name}.mp3`);
    a.preload = 'auto';
    a.volume = 0.85;
    const p = a.play();
    if (p && p.catch) p.catch(() => {});
  } catch { /* الوضع الصامت أو المتصفح رافض الصوت */ }
}
function setSfx(on) {
  try { localStorage.setItem('khu_sfx', on ? '1' : '0'); } catch { /* وضع خاص */ }
  document.querySelectorAll('[data-sfx]').forEach((b) => {
    b.textContent = on ? '🔊' : '🔇';
    b.setAttribute('aria-pressed', on ? 'false' : 'true');
    b.setAttribute('aria-label', on ? 'الصوت شغال — اضغط للكتم' : 'الصوت مكتوم — اضغط للتشغيل');
  });
  if (on) playSfx('correct');
}
const sfxButton = () => `<button class="sfxBtn" type="button" data-sfx aria-pressed="${sfxOn() ? 'false' : 'true'}" aria-label="${sfxOn() ? 'الصوت شغال — اضغط للكتم' : 'الصوت مكتوم — اضغط للتشغيل'}">${sfxOn() ? '🔊' : '🔇'}</button>`;

// ---------- لحظات بلس ----------
const plusMoment = { info: null, shownThisSession: false };
const dayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const readFlag = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const writeFlag = (k, v) => { try { localStorage.setItem(k, v); } catch { /* وضع خاص */ } };
const plusDismissedToday = () => readFlag('khu_plus_off') === dayKey();
function dismissPlusToday() { writeFlag('khu_plus_off', dayKey()); plusMoment.shownThisSession = true; }
async function plusInfo() {
  if (!plusMoment.info) {
    try { plusMoment.info = await api('plus/state'); } catch { plusMoment.info = { premium: true }; }
  }
  return plusMoment.info;
}
function plusOfferLine(p) {
  return `كل الدروس بدل ${num(p.freeLessons || 3)}، وإجابات بلا حد بدل ${num(p.freeAnswersPerDay || 20)} في اليوم، وتقرير تفصيلي لكل مهارة`;
}
function upsellSheet({ title, body, note }) {
  if (document.getElementById('upsell')) return;
  plusMoment.shownThisSession = true;
  const el = document.createElement('div');
  el.id = 'upsell';
  el.className = 'sheetWrap';
  el.innerHTML = `
    <div class="sheetBack" data-close="1"></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <h2>${esc(title)}</h2>
      <p>${esc(body)}</p>
      ${note ? `<p class="small muted">${esc(note)}</p>` : ''}
      <div class="row" style="margin-top:12px">
        <a class="btn gold" href="#/plus">اعرف عن Plus</a>
        <button class="btn ghost" type="button" data-close="1">مش دلوقتي</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) {
      dismissPlusToday();
      el.remove();
    }
  });
}
async function plusLineUnder(where) {
  if (plusMoment.shownThisSession || plusDismissedToday()) return;
  const p = await plusInfo();
  if (!p || p.premium) return;
  if (where.querySelector('.plusLine')) return;
  plusMoment.shownThisSession = true;
  const line = document.createElement('p');
  line.className = 'plusLine small muted';
  line.innerHTML = `عايز تكمل؟ <a href="#/plus">Plus</a> بيفتح ${esc(plusOfferLine(p))}.`;
  where.appendChild(line);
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
    err.data = data;
    throw err;
  }
  return data;
}

// ---------- speech ----------
// كروم أندرويد بيفشل في حالات كتير: الأصوات بتوصل متأخرة (voiceschanged)،
// ولو الكلام اتحفظ في متغيّر محلي بيتجمع كـgarbage قبل ما ينطق فيطلع ساكت،
// وcancel() ورا بعضه بياكل أول نطق. بنحل التلاتة هنا.
let enVoice = null;
let voicesReady = null;
let currentUtt = null;          // مرجع دائم: من غير كده كروم أندرويد بينطق ولا حاجة
let speechBroken = false;

function pickVoice() {
  try {
    const vs = window.speechSynthesis.getVoices() || [];
    enVoice = vs.find((v) => /en[-_]US/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang)) || null;
    return vs.length > 0;
  } catch { enVoice = null; return false; }
}

if ('speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function') {
  pickVoice();
  voicesReady = new Promise((resolve) => {
    if (pickVoice()) return resolve(true);
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(pickVoice() || true); } };
    window.speechSynthesis.onvoiceschanged = () => { pickVoice(); finish(); };
    setTimeout(finish, 1200);   // مفيش حدث أصوات؟ نكمّل برضه بـlang=en-US
  });
} else {
  speechBroken = true;
  voicesReady = Promise.resolve(false);
}

function speakEnglish(text) {
  if (speechBroken || !('speechSynthesis' in window)) {
    toast('الصوت مش متاح في المتصفح ده — افتح التطبيق في كروم أو سفاري');
    return;
  }
  const go = () => {
    try {
      const synth = window.speechSynthesis;
      if (synth.paused) synth.resume();
      synth.cancel();
      const u = new SpeechSynthesisUtterance(String(text));
      u.lang = 'en-US';
      u.rate = 0.85;
      u.pitch = 1;
      if (enVoice) u.voice = enVoice;
      let started = false;
      u.onstart = () => { started = true; };
      u.onerror = () => { started = true; };  // خطأ واضح من المحرّك، مش سكوت
      currentUtt = u;                         // امسكه عشان مايتجمعش
      // لو مفيش صوت طالع بعد ثانية ونص، نقولها بصراحة بدل السكوت
      setTimeout(() => {
        if (!started && !window.speechSynthesis.speaking) {
          toast('مفيش صوت طالع من الجهاز — اتأكد إن صوت الميديا مفتوح، أو افتح التطبيق في كروم/سفاري');
        }
      }, 1500);
      // cancel ثم speak فورًا بيسكتوا على أندرويد، فبنستنى شوية صغيرة
      setTimeout(() => { try { window.speechSynthesis.speak(u); } catch {} }, 60);
    } catch {
      toast('مش قادر أشغّل الصوت على الجهاز ده');
    }
  };
  Promise.resolve(voicesReady).then(go, go);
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
            <a class="btn ghost" href="/api/auth/google/start" style="display:block;text-align:center;margin:10px 0">الدخول بحساب جوجل</a>
            <a class="btn ghost" href="https://karoura-apps.vercel.app/?app=khutwa" style="display:block;text-align:center;margin:10px 0">دخول بحساب واحد لكل التطبيقات</a>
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
    <div class="row" style="align-items:center;margin-bottom:4px">
      <h1 style="margin:0">أهلاً ${esc(state.user.name)}</h1>
      ${sfxButton()}
    </div>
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
      <a class="btn ghost" href="#/report">التقرير</a>
      <button class="btn ghost" id="signout">خروج</button>
    </div>
    <div class="card plusCard" id="plusCard">
      <b>خطوة بلس</b>
      <p class="muted" id="plusLine">كل الدروس، وإجابات بلا حد، وتقرير تفصيلي — ١٠٠٠ جنيه مرة واحدة.</p>
      <a class="btn ghost small" href="#/plus">اعرف عن Plus</a>
    </div>`;

  api('plus/state').then((p) => {
    const card = document.getElementById('plusCard');
    if (!card) return;
    if (p.premium) { card.remove(); return; }
    const line = document.getElementById('plusLine');
    if (!line) return;
    line.textContent = p.lastRequest && p.lastRequest.status === 'pending'
      ? 'طلبك مستني التفعيل — أول ما نتأكد من التحويل هيشتغل على طول.'
      : `كل الدروس بدل ${num(p.freeLessons)}، وإجابات بلا حد بدل ${num(p.freeAnswersPerDay)} في اليوم، وتقرير تفصيلي — ${num(p.price)} جنيه مرة واحدة.`;
  }).catch(() => {});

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
      if (err.status === 402 && err.data && err.data.plus) {
        const p = await plusInfo();
        upsellSheet({
          title: 'خلصت إجاباتك المجانية النهاردة',
          body: `استعملت ${num(err.data.used)} من ${num(err.data.limit)} إجابة في الخطة المجانية. بلس بيفتحلك ${plusOfferLine(p)}.`,
          note: `الاشتراك ${num(p.price)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
        });
        location.hash = '#/learn';
        return;
      }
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
         <p class="heard" id="heard">لو الميكروفون مش سامعك، فيه زرار تحت بديل.</p>
         <button class="btn ghost small" id="selfCheck">الميكروفون مش سامع؟ قولها ودوس هنا</button>`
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
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
        <a class="btn ghost small" href="#/learn">رجوع</a>
        <span class="pill">${s.correct} صح من ${s.asked}</span>
        ${sfxButton()}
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
    const heardEl = document.getElementById('heard');
    const say = (t) => { if (heardEl) heardEl.textContent = t; };

    mic.addEventListener('click', async () => {
      if (s.busy) return;
      if (!SR) { say('المتصفح ده مش بيسجّل صوت — افتح في كروم على أندرويد أو سفاري على آيفون.'); return; }
      if (!window.isSecureContext) { say('التسجيل محتاج اتصال آمن (https).'); return; }

      mic.classList.add('on');
      say('بستأذن الميكروفون…');

      // الإذن الأول، وبعدين التسجيل: على أندرويد لازم getUserMedia قبل recognition
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
      } catch (err) {
        mic.classList.remove('on');
        say(err && err.name === 'NotAllowedError'
          ? 'لازم تسمح للميكروفون: من أيقونة القفل جنب اللينك ← أذونات ← ميكروفون ← سماح.'
          : 'مش قادر أوصل للميكروفون. اتأكد إنه مش مستخدم في تطبيق تاني.');
        return;
      }

      let rec;
      try { rec = new SR(); } catch { mic.classList.remove('on'); say('الميكروفون مش شغال هنا.'); return; }
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 3;
      say('بتسمعك… اتكلم دلوقتي');

      rec.onresult = async (ev) => {
        mic.classList.remove('on');
        const said = String((ev.results[0] && ev.results[0][0] && ev.results[0][0].transcript) || '').trim();
        if (!said) { say('مسمعتش حاجة، جرّب تاني — اتكلم أقرب للميكروفون.'); return; }
        say('سمعتك: ' + said);
        s.busy = true;
        await submit({ transcript: said });
      };

      rec.onerror = (ev) => {
        mic.classList.remove('on');
        const code = (ev && ev.error) || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          say('لازم تسمح للميكروفون من إعدادات المتصفح، وبعدها جرّب تاني.');
        } else if (code === 'no-speech') {
          say('مسمعتش حاجة، جرّب تاني — اتكلم أقرب للميكروفون.');
        } else if (code === 'network') {
          say('التعرّف على الصوت محتاج نت. لو النت شغال، جرّب كروم بدل المتصفح اللي جوّه التطبيق.');
        } else if (code === 'audio-capture') {
          say('مفيش ميكروفون متاح على الجهاز ده.');
        } else {
          say('مقدرتش أسمعك، جرّب تاني أو دوس «قلتها بصوت عالي».');
        }
      };

      rec.onend = () => mic.classList.remove('on');
      try { rec.start(); } catch { mic.classList.remove('on'); say('جرّب تدوس تاني — التسجيل مبدأش.'); }
    });
  }

  const selfCheck = document.getElementById('selfCheck');
  if (selfCheck) {
    selfCheck.addEventListener('click', async () => {
      if (s.busy) return;
      s.busy = true;
      const h = document.getElementById('heard');
      if (h) h.textContent = 'تمام — سجّلناها ليك.';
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
    playSfx(data.correct ? 'correct' : 'wrong');
    setTimeout(() => speakEnglish(data.expected), 260);

    if (!plusMoment.shownThisSession && !plusDismissedToday()) {
      plusInfo().then((p) => { if (p && !p.premium) plusLineUnder(document.querySelector('.practice') || view); }).catch(() => {});
    }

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
  playSfx(session.score >= 80 ? 'result-good' : 'result-mid');
  if (!readFlag('khu_plus_first')) {
    writeFlag('khu_plus_first', dayKey());
    plusInfo().then((p) => {
      if (p && !p.premium) {
        const card = view.querySelector('.card');
        if (!card || card.querySelector('.plusLine')) return;
        const line = document.createElement('p');
        line.className = 'plusLine small muted';
        line.innerHTML = `عايز المزيد؟ <a href="#/plus">Plus</a> بيفتح ${esc(plusOfferLine(p))}.`;
        card.appendChild(line);
      }
    }).catch(() => {});
  }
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


// ---------- خطوة بلس ----------
async function viewPlus() {
  view.innerHTML = `<div class="loading">بنجهّز صفحة بلس…</div>`;
  const d = await api('plus/state');
  plusMoment.info = d;
  const rows = d.features.map((f) => `
    <div class="prow"><span>${esc(f.title)}</span><b class="pf">${esc(f.free)}</b><b class="pp">${esc(f.plus)}</b></div>`).join('');

  const formCard = d.premium ? '' : d.lastRequest && d.lastRequest.status === 'pending' ? '' : `<div class="card">
          <h2>بعد ما تحوّل</h2>
          <p class="muted">حوّل ${num(d.price)} جنيه على إنستاباي (${esc(d.payHandle)}) واكتب رقم العملية هنا، أو ارفع صورة الإيصال.</p>
          <div class="field"><label for="sname">الاسم اللي حوّلت بيه</label><input id="sname" autocomplete="name" required></div>
          <div class="field"><label for="sphone">رقم الموبايل اللي حوّلت منه</label><input id="sphone" type="tel" inputmode="tel" dir="ltr" required></div>
          <div class="field"><label for="ref">رقم عملية التحويل</label><input id="ref" inputmode="numeric" autocomplete="off"></div>
          <div class="field"><label for="receipt">أو صورة الإيصال</label><input id="receipt" type="file" accept="image/*"></div>
          <p class="err" id="plusErr"></p>
          <button class="btn gold" id="sendPlus" type="button">ابعت الطلب</button>
        </div>`;
  const status = d.premium
    ? `<div class="card"><h2>بلس شغال</h2><p class="muted">${d.premiumUntil ? 'الاشتراك لحد ' + esc(new Date(d.premiumUntil).toLocaleDateString('ar-EG')) : 'الاشتراك مدى الحياة.'}</p></div>`
    : d.lastRequest && d.lastRequest.status === 'pending'
      ? `<div class="card"><h2>طلبك وصل</h2><p class="muted">مستني مراجعة التحويل. أول ما نتأكد هنفعّله على طول.</p></div>`
      : '';

  view.innerHTML = `
    <h1>خطوة بلس</h1>
    <p class="lede">دفعة واحدة على إنستاباي، والتفعيل بإيد — من غير كروت ولا اشتراك تلقائي.</p>
    ${status}
    <div class="card">
      <h2>اللي بياخده المشترك</h2>
      <div class="prow head"><span></span><b class="pf">مجانًا</b><b class="pp">بلس</b></div>
      ${rows}
      <p class="price">${num(d.price)} <small>جنيه</small></p>
      <p class="muted small">دفعة واحدة. مدة الاشتراك بتتحدد وقت التفعيل (شهر / سنة / مدى الحياة).</p>
      <a class="btn gold" href="${esc(d.payUrl)}" target="_blank" rel="noopener">افتح لينك الدفع على إنستاباي</a>
      <p class="muted small">أو حوّل على: <b dir="ltr">${esc(d.payHandle)}</b></p>
    </div>
    ${formCard}
    <div class="row" style="margin-top:10px">
      <a class="btn ghost" href="#/learn">رجوع</a>
      ${sfxButton()}
    </div>`;

  const send = document.getElementById('sendPlus');
  if (send) {
    send.addEventListener('click', async () => {
      const errEl = document.getElementById('plusErr');
      errEl.textContent = '';
      const reference = (document.getElementById('ref') || {}).value || '';
      const file = (document.getElementById('receipt') || {}).files?.[0];
      let receipt = null;
      if (file) {
        if (file.size > 1200000) { errEl.textContent = 'الصورة كبيرة — خليها أصغر من ١.٢ ميجا'; return; }
        receipt = await new Promise((res) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result || ''));
          fr.onerror = () => res(null);
          fr.readAsDataURL(file);
        });
      }
      send.disabled = true;
      try {
        await api('plus/request', { method: 'POST', body: { reference, receipt,
          senderName: (document.getElementById('sname') || {}).value || '',
          senderPhone: (document.getElementById('sphone') || {}).value || '' } });
        plusMoment.info = null;
        toast('وصلنا طلبك — مستني المراجعة');
        viewPlus();
      } catch (err) {
        errEl.textContent = err.message;
        send.disabled = false;
      }
    });
  }
}

// ---------- التقرير التفصيلي (بلس) ----------
async function viewReport() {
  view.innerHTML = `<div class="loading">بنجهّز التقرير…</div>`;
  let d;
  try {
    d = await api('report');
  } catch (err) {
    if (err.status === 402 && err.data && err.data.plus) {
      let price = 1000;
      try { const st = await api('plus/state'); price = st.price || price; } catch { /* الافتراضي */ }
      upsellSheet({
        title: 'التقرير التفصيلي في بلس',
        body: 'التقرير بيوريك كل مهارة لوحدها (سماع، قراءة، كلام، استخدام)، أقوى الكلمات وضعفها، وآخر ١٢ جلسة — وده بيفتح مع بلس.',
        note: `الاشتراك ${num(price)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
      });
      location.hash = '#/learn';
      return;
    }
    throw err;
  }

  const label = { listen: 'سماع', read: 'قراءة', speak: 'كلام', use: 'استخدام' };
  const skills = Object.entries(d.bySkill).map(([k, v]) => `
    <div class="prow"><span>${label[k] || k}</span><b class="pf">${num(v.attempts)} محاولة</b><b class="pp">${num(v.accuracy)}%</b></div>`).join('');
  const weak = d.weak.length
    ? d.weak.map((w) => `<span class="pill">${esc(w.key)} · ${label[w.skill] || w.skill}</span>`).join(' ')
    : '<span class="muted">مفيش كلمات ضعيفة مسجّلة لحد دلوقتي.</span>';
  const sessions = d.sessions.length
    ? d.sessions.map((x) => `<div class="prow"><span>${esc(new Date(x.endedAt).toLocaleDateString('ar-EG'))}</span><b class="pf">${num(x.correct)}/${num(x.total)}</b><b class="pp">${num(x.score)}%</b></div>`).join('')
    : '<p class="muted">لسه مفيش جلسات.</p>';

  view.innerHTML = `
    <div class="row" style="align-items:center">
      <h1 style="margin:0">التقرير</h1>
      ${sfxButton()}
    </div>
    <div class="card">
      <h2>المهارات</h2>
      ${skills}
    </div>
    <div class="card">
      <h2>كلمات محتاجة شغل</h2>
      <p>${weak}</p>
    </div>
    <div class="card">
      <h2>آخر الجلسات</h2>
      ${sessions}
    </div>
    <div class="row" style="margin-top:10px">
      <a class="btn ghost" href="#/progress">تقدّمي</a>
      <a class="btn ghost" href="#/learn">رجوع</a>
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
    if (hash === '#/plus') return viewPlus();
    if (hash === '#/report') return viewReport();
    return viewLanding();
  } catch (err) {
    if (err.status === 401) { state.user = null; location.hash = '#/'; return; }
    view.innerHTML = `<div class="card"><h2>حصل خطأ</h2><p class="muted">${esc(err.message)}</p>
      <a class="btn ghost" href="#/learn">جرّب تاني</a></div>`;
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sfx]');
  if (b) { e.preventDefault(); setSfx(!sfxOn()); }
});

window.addEventListener('hashchange', route);
route();

// PWA: installable app shell for خطوة.
let INSTALL_PROMPT = null;
if ('serviceWorker' in navigator) {
  // لو النسخة الجديدة من الـservice worker خدت مكان القديمة، نعمل تحديث مرة واحدة
  // عشان الصفحة تفتح على الكود الجديد من غير ما المستخدم يعمل حاجة.
  let swReloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloaded) return;
    swReloaded = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => reg.update()).catch(() => {});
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
    b.className = 'install'; b.style.cssText = 'margin-inline-start:8px;cursor:pointer';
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
