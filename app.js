(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const number = (value) => String(Math.round(Number(value || 0)));
  const percent = (value, total) => total ? Math.max(0, Math.min(100, value * 100 / total)) : 0;
  const randomItem = (items) => items?.length ? items[Math.floor(Math.random() * items.length)] : null;
  const shuffled = (items) => {
    const copy = [...(items || [])];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  let DATA = null;
  let slides = [];
  let slideIndex = 0;
  let totalGuess = null;
  let heartGuess = null;
  let heartOrder = null;
  let heartOrderConfirmed = false;
  let totalGuessTimer = null;
  let transitionLock = false;
  let touchStartX = null;
  let touchStartY = null;
  let activeGame = null;

  const senders = () => DATA?.meta?.senders || DATA?.games?.senders || ['You', 'Them'];
  const first = () => senders()[0];
  const second = () => senders()[1];
  const senderName = (name) => esc(name || '');
  const statBox = (value, label) => `<div class="stat-box"><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`;

  const pairBars = (values, labels = senders()) => {
    const max = Math.max(1, ...labels.map(name => Number(values?.[name] || 0)));
    return `<div class="duo-bars">${labels.map(name => {
      const val = Number(values?.[name] || 0);
      return `<div class="duo-person"><div class="duo-top"><span>${senderName(name)}</span><b>${number(val)}</b></div><div class="duo-track"><div class="duo-fill" style="width:${percent(val, max)}%"></div></div></div>`;
    }).join('')}</div>`;
  };

  const snippetMarkup = (samples) => (samples || []).map(s => `
    <div class="snippet">
      <div class="snippet-meta">${senderName(s.sender)}${s.time ? ` · ${esc(s.time)}` : ''}</div>
      <div class="snippet-text">${esc(s.text)}</div>
    </div>`).join('');

  function relationshipWordListMarkup(rows) {
    const counts = {};
    for (const person of senders()) {
      counts[person] = Object.fromEntries((rows?.[person] || []).map(item => [item.word, Number(item.count || 0)]));
    }
    const groups = [
      { title: 'AFFECTION', words: ['baby', 'bebe', 'bebecito/a', 'cachorrito/a', 'amor', 'puppy', 'bubu', 'amorcito', 'osito/a', 'corazón', 'corazoncito', 'cielo', 'cielito/a'] },
      { title: 'COMPLIMENTS', words: ['beautiful', 'gorgeous', 'handsome', 'lovely', 'pretty', 'cute', 'hot', 'hottie', 'lindo/a', 'lindísimo/a'] },
      { title: 'LOVE WORDS', words: ['te amo', 'love you / u'] },
    ];
    const allWords = groups.flatMap(group => group.words);
    const totals = Object.fromEntries(allWords.map(word => [word, senders().reduce((sum, person) => sum + Number(counts[person]?.[word] || 0), 0)]));
    const max = Math.max(1, ...Object.values(totals));
    return `<div class="relationship-word-list">${groups.map(group => `
      <section class="relationship-group">
        <h3>${esc(group.title)}</h3>
        ${group.words.map(word => {
          const total = totals[word] || 0;
          const firstCount = Number(counts[first()]?.[word] || 0);
          const secondCount = Number(counts[second()]?.[word] || 0);
          return `<div class="relationship-word-row">
            <strong class="relationship-word-name">${esc(word)}</strong>
            <div class="relationship-word-track"><span style="width:${percent(total, max)}%"></span></div>
            <b class="relationship-word-total">${number(total)}</b>
            <div class="relationship-word-by">${senderName(first())} ${number(firstCount)} <i>·</i> ${senderName(second())} ${number(secondCount)}</div>
          </div>`;
        }).join('')}
      </section>`).join('')}</div>`;
  }

  function displayHeartEmoji(value) {
    const emoji = String(value || '').replace(/\uFE0E/g, '');
    const simpleHeart = ['❤', '♥', '♡', '❣'];
    if (simpleHeart.includes(emoji) && !emoji.includes('\uFE0F')) return `${emoji}\uFE0F`;
    return emoji;
  }

  function heartRankingMarkup(rows) {
    const list = rows || [];
    if (!list.length) return '<p class="body-copy">No heart emojis appeared in the messages.</p>';
    return `<ol class="heart-rank-list">${list.map((item, index) => `
      <li class="heart-rank-row">
        <span class="heart-rank-index">${String(index + 1).padStart(2, '0')}</span>
        <span class="heart-rank-emoji">${esc(displayHeartEmoji(item.emoji))}</span>
        <span class="heart-rank-count">${number(item.count)}</span>
      </li>`).join('')}</ol>`;
  }

  function conversationThreadMarkup(groups, extraClass = '') {
    return `<div class="chat-thread ${esc(extraClass)}">${groups.map(group => `
      <div class="chat-bubble ${group.side === 'right' ? 'chat-bubble-right' : 'chat-bubble-left'}">
        <div class="chat-sender">${esc(group.sender)}</div>
        <div class="chat-lines">${group.lines.map(line => `
          <div class="chat-line"><time>${esc(line.time || '')}</time><span>${esc(line.text)}</span></div>`).join('')}
        </div>
      </div>`).join('')}</div>`;
  }

  function heartRows() {
    return (DATA.hearts?.top || []).slice(0, 5).map(item => ({ emoji: item.emoji, count: Number(item.count || 0) }));
  }

  function heartOrderEditorMarkup() {
    return `<ol class="heart-order-list" id="heartOrderList" aria-label="Your heart emoji order"></ol>
      <div class="heart-order-actions"><button type="button" class="heart-confirm-button" id="checkHeartOrder">Reveal</button></div>`;
  }

  function longestRunRowsMarkup(data) {
    return `<div class="longest-run-list">${senders().map(person => {
      const item = data?.[person] || {};
      return `<div class="longest-run-row">
        <div class="longest-run-person">${senderName(person)}</div>
        <div class="longest-run-count">${number(item.count || 0)} <span>${Number(item.count || 0) === 1 ? 'text in a row' : 'texts in a row'}</span></div>
        <div class="longest-run-date">${esc(item.date || 'No consecutive run found')}${item.start_time ? ` · ${esc(item.start_time)}${item.end_time && item.end_time !== item.start_time ? `–${esc(item.end_date && item.end_date !== item.date ? `${item.end_date} ${item.end_time}` : item.end_time)}` : ''}` : ''}</div>
      </div>`;
    }).join('')}</div>`;
  }

  function buildSlides() {
    const O = DATA.overview || {};
    const A = DATA.activity || {};
    const P = DATA.people || {};
    const W = DATA.words || {};
    const S = senders();
    const heartCounts = P.hearts_by_sender || {};
    const heartTotal = Number(DATA.hearts?.total ?? S.reduce((sum, sender) => sum + Number(heartCounts[sender] || 0), 0));
    const busiest = A.busiest_day || {};
    const pages = Number(O.pages || 0);
    const pageCopy = `If our chat were a book, it would be ${number(pages)} pages long!`;
    const firstName = senderName(S[0]);
    const secondName = senderName(S[1]);
    const longestDisplayName = Math.max(1, ...S.map(name => Array.from(String(name || '')).length));
    const finalNameFont = Math.min(25, Math.max(12, Math.floor(190 / (longestDisplayName * 0.56))));

    const busiestExchange = [
      { sender: 'Sabinito', side: 'left', lines: [
        { time: '16:18', text: 'A russian a gringo and an italian are in a prison' },
        { time: '16:18', text: "And they're being interrogated" },
      ]},
      { sender: 'Tommatita', side: 'right', lines: [
        { time: '16:18', text: 'ajaaa' },
        { time: '17:48', text: 'Bebe' },
        { time: '17:48', text: 'Can i eat' },
        { time: '17:48', text: 'Ur belly' },
        { time: '17:48', text: 'When i get hungry' },
        { time: '17:48', text: 'Bebe can i eat ur nose' },
        { time: '17:49', text: 'Bebe' },
        { time: '17:49', text: 'Can i eat' },
        { time: '17:49', text: 'Urrr' },
        { time: '17:49', text: 'Cheek' },
      ]},
    ];
    const chipilMessages = [
      { time: '01:59', text: 'Iiif u dont answer in 10 seconds, u have to get me floooowers when we meet' },
      { time: '01:59', text: 'Take notes from now' },
      { time: '01:59', text: 'Okieeeee if u doooont aswer on 10 seconds' },
      { time: '02:00', text: 'U have to give me one of ur sweaters' },
      { time: '02:01', text: 'Uuu have tooooooo' },
      { time: '02:01', text: 'Braid my hair everynight' },
      { time: '02:02', text: 'If u dont answer in 20 seconds, u have tooo' },
      { time: '02:02', text: 'Carry my bag when we go out' },
      { time: '02:04', text: 'U have go out with me wherever i want when i ask u' },
      { time: '02:06', text: 'U have to watch a SUPER SILLY romance movie with me' },
    ];
    const chipilThread = [{ sender: 'Tommatita', side: 'right', lines: chipilMessages }];
    const firstLoveThread = [
      { sender: 'Tommatita', side: 'right', lines: [{ time: '21:47', text: 'Lyyyy' }] },
      { sender: 'Sabinito', side: 'left', lines: [
        { time: '21:47', text: 'Love u bbbb' },
        { time: '21:47', text: 'Byeeee' },
      ]},
      { sender: 'Tommatita', side: 'right', lines: [{ time: '21:47', text: 'Love u too bye ❤️' }] },
    ];

    return [
      {
        id: 'cover', theme: 'cover',
        html: `<div class="cover-layout"><h1 class="cover-title">A year of us</h1><div class="cover-date"><span>${esc(DATA.meta?.first_date || '')}</span><i>—</i><span>${esc(DATA.meta?.last_date || '')}</span></div></div><div class="cover-orbit orbit-one"></div><div class="cover-orbit orbit-two"></div><div class="cover-heart">♥</div>`
      },
      {
        id: 'guess-total', theme: 'blush',
        html: `
          <div class="guess-decor" aria-hidden="true"><span class="guess-heart guess-heart-one">♥</span><span class="guess-heart guess-heart-two">♥</span><span class="guess-heart guess-heart-three">♡</span><i class="guess-spark guess-spark-one"></i><i class="guess-spark guess-spark-two"></i></div>
          <h2 class="headline">How many messages<br>do you think we<br><em>exchanged?</em></h2>
          <div class="guess-field-wrap"><input id="totalGuessInput" class="guess-input" type="number" min="0" inputmode="numeric" placeholder="Your number" aria-label="Guess the total number of messages"></div>
          <p class="guess-footnote">Take a guess!</p>`
      },
      {
        id: 'total-messages', theme: 'peach',
        html: `
          <div class="total-poster">
            <h2 class="headline total-poster-heading">We have exchanged</h2>
            <div class="total-poster-number">
              <span class="total-poster-heart" aria-hidden="true">♥</span>
              <strong class="metric-number total-number" data-count="${Number(O.total_messages || 0)}">${number(O.total_messages)}</strong>
              <span class="total-message-caption">messages</span>
            </div>
            <div class="total-poster-divider" aria-hidden="true"><i></i><b>♥</b><i></i></div>
            <p class="book-length-copy">${esc(pageCopy)}</p>
          </div>`
      },
      {
        id: 'busiest-day', theme: 'berry',
        html: `
          <h2 class="headline">The day we texted<br>the <em>most!</em></h2>
          <div class="busy-stat-row"><strong class="metric-number" data-count="${Number(busiest.count || 0)}">${number(busiest.count || 0)}</strong><span>messages</span></div>
          <div class="busy-date">${esc(busiest.date || '')}</div>
          ${conversationThreadMarkup(busiestExchange, 'busy-chat-thread')}`
      },
      {
        id: 'heart-guess', theme: 'coral',
        html: `
          <h2 class="headline">Who sent more<br><em>hearts?</em></h2>
          <p class="heart-total-line">${number(heartTotal)} hearts between us</p>
          <div class="heart-question-label">PICK ONE</div>
          <div class="heart-sender-options">${S.map(person => `<button type="button" class="person-choice heart-person-choice" data-heart-choice="${esc(person)}"><span class="heart-person-name">${senderName(person)}</span><strong class="heart-person-count" aria-live="polite"></strong></button>`).join('')}</div>
          <h3 class="heart-order-heading">What hearts did we send the most?</h3>
          <p class="heart-order-subheading">Put the hearts in order.</p>
          ${heartOrderEditorMarkup()}`
      },
      {
        id: 'first-love', theme: 'cherry',
        html: `
          <h2 class="headline first-love-title">When we both said it<br>for the first time.</h2>
          <div class="shared-love-date">5 March 2026</div>
          ${conversationThreadMarkup(firstLoveThread)}`
      },
      {
        id: 'relationship-words', theme: 'night',
        html: `
          <h2 class="headline">The words we<br><em>use the most.</em></h2>
          ${relationshipWordListMarkup(W.relationship_words || {})}`
      },
      {
        id: 'chipil-record', theme: 'coral',
        html: `
          <h2 class="headline chipil-title">Tommatita is the most <em>chipilita</em>.</h2>
          <div class="chipil-record-number">265</div>
          <p class="chipil-subtitle">texts in a row on <strong>8 September 2026</strong>.</p>
          <div class="chipil-chat-label">A FEW OF THE MESSAGES</div>
          ${conversationThreadMarkup(chipilThread)}`
      },
      {
        id: 'final', theme: 'final',
        html: `
          <div class="final-heart-decor final-heart-one">♥</div><div class="final-heart-decor final-heart-two">♥</div><div class="final-heart-decor final-heart-three">♥</div>
          <div class="final-recap"><div class="final-names" style="--final-name-font:${finalNameFont}px"><span>${secondName}</span><b>♥</b><span>${firstName}</span></div><p class="recap-signoff">This is the first, but there are still many years to come.</p><div class="final-thread-link" aria-hidden="true"><svg viewBox="0 0 320 96" role="presentation"><path class="thread-shadow" d="M8 48 C22 8 68 3 82 31 C96 59 55 86 34 60 C18 40 39 20 64 25 C94 31 102 77 132 72 C159 67 143 22 174 18 C203 14 205 61 235 58 C252 56 260 48 292 48"/><path class="thread-main" d="M8 48 C22 8 68 3 82 31 C96 59 55 86 34 60 C18 40 39 20 64 25 C94 31 102 77 132 72 C159 67 143 22 174 18 C203 14 205 61 235 58 C252 56 260 48 292 48"/><path class="thread-arrow" d="M276 32 L296 48 L276 64"/></svg></div></div>`
      },
      {
        id: 'another-years', theme: 'raspberry',
        html: `
          <div class="another-years-wrap">
            <div class="another-years-heart-field" aria-hidden="true"><span>♥</span><span>♡</span><span>♥</span><span>♡</span><span>♥</span><span>♡</span><span>♥</span></div>
            <h2 class="another-years-intro">We will be together another year, then another one, then another...</h2>
            <p class="another-years-overflow">aaaand ${Array.from({ length: 10 }, (_, index) => `<span>${index < 9 ? 'another one,' : 'another one…'}</span>`).join(' ')}</p>
          </div>`
      }
    ];
  }

  function renderProgress() {
    const host = $('#storyProgress');
    host.innerHTML = slides.map((_, index) => `<span class="progress-segment ${index < slideIndex ? 'done' : index === slideIndex ? 'current' : ''}"><i></i></span>`).join('');
  }

  function shuffledHeartOrder() {
    const actual = heartRows().map(item => item.emoji);
    const shuffled = [...actual];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (shuffled.length > 1 && shuffled.every((emoji, index) => emoji === actual[index])) {
      shuffled.unshift(shuffled.pop());
    }
    return shuffled;
  }

  function renderHeartOrderList() {
    const list = $('#heartOrderList');
    if (!list) return;
    const actual = heartRows().sort((a, b) => b.count - a.count);
    const rows = heartOrderConfirmed ? actual : heartOrder.map(emoji => ({ emoji, count: null }));
    list.innerHTML = rows.length ? rows.map((item, index) => {
      const top = heartOrderConfirmed && index === 0;
      return `<li class="heart-order-list-item">
        <button type="button" class="heart-order-item ${top ? 'is-top' : ''} ${heartOrderConfirmed ? '' : 'is-sortable'}" data-heart-index="${index}" ${heartOrderConfirmed ? 'disabled' : ''} draggable="false" aria-label="Position ${index + 1}: ${esc(displayHeartEmoji(item.emoji))}">
          <span class="heart-order-rank">${String(index + 1).padStart(2, '0')}</span>
          <span class="heart-order-emoji">${esc(displayHeartEmoji(item.emoji))}</span>
          ${heartOrderConfirmed ? `<span class="heart-order-item-caption">${top ? 'MOST SENT' : ''}</span><strong class="heart-order-count">${number(item.count)}</strong>` : ''}
        </button>
      </li>`;
    }).join('') : '<li class="heart-order-empty">No heart emojis were found in this chat.</li>';

    if (!heartOrderConfirmed) {
      $$('[data-heart-index]', list).forEach(button => {
        let drag = null;
        button.addEventListener('pointerdown', event => {
          if (event.button !== 0 || heartOrderConfirmed) return;
          event.preventDefault();
          drag = {
            from: Number(button.dataset.heartIndex),
            pointerId: event.pointerId,
            startY: event.clientY,
            moved: false,
            element: button,
          };
          button.setPointerCapture(event.pointerId);
        });
        button.addEventListener('pointermove', event => {
          if (!drag || drag.pointerId !== event.pointerId) return;
          const deltaY = event.clientY - drag.startY;
          if (Math.abs(deltaY) > 4) {
            drag.moved = true;
            button.classList.add('is-dragging');
            button.style.transform = `translateY(${deltaY}px)`;
          }
        });
        const finishDrag = (event, cancelled = false) => {
          if (!drag || drag.pointerId !== event.pointerId) return;
          const state = drag;
          drag = null;
          button.classList.remove('is-dragging');
          button.style.transform = '';
          if (cancelled || !state.moved || heartOrderConfirmed) return;

          const remainingRows = $$('[data-heart-index]', list).filter(row => row !== button);
          let target = remainingRows.findIndex(row => event.clientY < row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2);
          if (target < 0) target = remainingRows.length;
          const [movedEmoji] = heartOrder.splice(state.from, 1);
          heartOrder.splice(target, 0, movedEmoji);
          renderHeartOrderList();
        };
        button.addEventListener('pointerup', event => finishDrag(event, false));
        button.addEventListener('pointercancel', event => finishDrag(event, true));
      });
    }
  }

  function updateHeartSlideState() {
    if (!$('#heartOrderList')) return;
    const heartCounts = DATA.people?.hearts_by_sender || {};
    const people = senders().map(name => ({ name, count: Number(heartCounts[name] || 0) }));
    const winner = people[0].count === people[1].count ? null : [...people].sort((a, b) => b.count - a.count)[0].name;

    $$('[data-heart-choice]').forEach(button => {
      const name = button.dataset.heartChoice;
      button.classList.toggle('selected', name === heartGuess);
      button.classList.toggle('is-correct', heartOrderConfirmed && Boolean(winner) && name === winner);
      button.classList.toggle('is-tied', heartOrderConfirmed && !winner);
      const countNode = $('.heart-person-count', button);
      if (countNode) countNode.textContent = heartOrderConfirmed ? number(heartCounts[name] || 0) : '';
      button.disabled = heartOrderConfirmed;
    });

    renderHeartOrderList();
    const check = $('#checkHeartOrder');
    if (check) {
      check.disabled = heartOrderConfirmed || !heartOrder?.length || !heartGuess;
      check.textContent = 'Reveal';
    }
    const next = $('#nextSlide');
    if (next && slides[slideIndex]?.id === 'heart-guess') next.disabled = !heartGuess || !heartOrderConfirmed;
  }

  function renderSlide() {
    const shell = $('#storyShell');
    const slide = slides[slideIndex];
    shell.className = `story-shell theme-${slide.theme}`;
    const content = $('#storyContent');
    content.innerHTML = slide.html;
    content.className = `story-content theme-${slide.theme} slide-enter`;
    content.scrollTop = 0;

    if (slide.id === 'guess-total' && totalGuess !== null && $('#totalGuessInput')) {
      $('#totalGuessInput').value = String(totalGuess);
    }
    if (slide.id === 'heart-guess') {
      if (heartOrder === null) {
        heartOrder = shuffledHeartOrder();
        if (!heartOrder.length) heartOrderConfirmed = true;
      }
      updateHeartSlideState();
    }

    $('#storyPosition').textContent = `${String(slideIndex + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`;
    $('#prevSlide').disabled = slideIndex === 0;
    $('#nextSlide').textContent = slideIndex === slides.length - 1 ? '↗' : '→';
    $('#nextSlide').setAttribute('aria-label', slideIndex === slides.length - 1 ? 'Open the games' : 'Next story');
    if (slide.id !== 'heart-guess') $('#nextSlide').disabled = false;
    renderProgress();
    bindSlideInteractions();
    animateVisibleNumbers();
  }

  function animateVisibleNumbers() {
    $$('#storyContent [data-count]').forEach(node => {
      const target = Number(node.dataset.count || 0);
      const duration = 850;
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const formatted = number(Math.round(target * eased));
        node.textContent = node.dataset.suffix ? `${formatted}${node.dataset.suffix}` : formatted;
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  function parseGuess(value) {
    const raw = String(value || '').trim().replace(/[\s,._]/g, '');
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
  }

  function scheduleTotalGuess() {
    const input = $('#totalGuessInput');
    if (!input || transitionLock) return;
    clearTimeout(totalGuessTimer);
    const parsed = parseGuess(input.value);
    if (parsed === null) return;
    input.classList.add('is-typing');
    totalGuessTimer = setTimeout(() => submitTotalGuess(false), 1800);
  }

  function submitTotalGuess(immediate = true) {
    const input = $('#totalGuessInput');
    if (!input || transitionLock) return;
    const parsed = parseGuess(input.value);
    if (parsed === null) return;
    clearTimeout(totalGuessTimer);
    totalGuess = parsed;
    transitionLock = true;
    input.classList.remove('is-typing');
    input.classList.add('guess-submitted');
    setTimeout(() => {
      transitionLock = false;
      nextSlide();
    }, immediate ? 250 : 650);
  }

  function bindSlideInteractions() {
    const input = $('#totalGuessInput');
    if (input) {
      input.addEventListener('input', scheduleTotalGuess);
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          submitTotalGuess(true);
        }
      });
      input.addEventListener('paste', () => setTimeout(scheduleTotalGuess, 0));
    }

    $$('[data-heart-choice]').forEach(button => button.addEventListener('click', () => {
      if ((heartOrderConfirmed && heartGuess) || transitionLock) return;
      heartGuess = button.dataset.heartChoice;
      updateHeartSlideState();
    }));

    const checkHeartOrder = $('#checkHeartOrder');
    if (checkHeartOrder) checkHeartOrder.addEventListener('click', () => {
      if (heartOrderConfirmed || !heartOrder?.length) return;
      heartOrderConfirmed = true;
      updateHeartSlideState();
    });
  }

  function nextSlide() {
    if (transitionLock) return;
    if (slides[slideIndex]?.id === 'heart-guess' && (!heartGuess || !heartOrderConfirmed)) return;
    clearTimeout(totalGuessTimer);
    if (slideIndex < slides.length - 1) {
      slideIndex += 1;
      renderSlide();
    } else {
      openGames();
    }
  }

  function previousSlide() {
    if (transitionLock) return;
    clearTimeout(totalGuessTimer);
    if (slideIndex > 0) {
      slideIndex -= 1;
      renderSlide();
    }
  }

  function openGames() {
    $('#storyShell').classList.add('hidden');
    $('#gamesShell').classList.remove('hidden');
    $('#gamesHome').classList.remove('hidden');
    $('#gameStage').classList.add('hidden');
    renderGameMenu();
  }

  function returnToWrapped() {
    $('#gamesShell').classList.add('hidden');
    activeGame = null;
    $('#storyShell').classList.remove('hidden');
    slideIndex = slides.length - 1;
    renderSlide();
  }

  function renderGameMenu() {
    const games = [
      { id: 'higher', icon: '↗', title: 'Higher or Lower', desc: 'Which word appeared more often?' },
      { id: 'whoMore', icon: '♥', title: 'Who Says It More?', desc: 'Who said this word more often?' },
      { id: 'complete', icon: '▦', title: 'Complete the Phrase', desc: 'Pick the ending you used most.' },
    ];
    $('#gameGrid').innerHTML = games.map(game => `
      <button class="game-tile" type="button" data-game="${game.id}">
        <span class="tile-icon">${game.icon}</span>
        <span class="game-tile-copy"><strong>${game.title}</strong><small>${game.desc}</small></span>
        <span class="game-tile-arrow" aria-hidden="true">↗</span>
      </button>`).join('');
    $$('#gameGrid [data-game]').forEach(button => button.addEventListener('click', () => openGame(button.dataset.game)));
  }

  function gameStage(title, prompt, content) {
    const home = $('#gamesHome');
    const stage = $('#gameStage');
    home.classList.add('hidden');
    stage.classList.remove('hidden');
    stage.innerHTML = `
      <div class="game-stage-head"><h2>${title}</h2><button class="game-back" id="gameBack" type="button">← ALL GAMES</button></div>
      ${prompt ? `<p class="game-prompt">${prompt}</p>` : ''}<div class="game-round-body">${content || ''}</div>`;
    $('#gameBack').addEventListener('click', () => {
      stage.classList.add('hidden');
      home.classList.remove('hidden');
      activeGame = null;
    });
    return stage;
  }

  function gameQuestionCounter() {
    if (!activeGame) return '';
    const current = activeGame.type === 'higher' ? activeGame.roundIndex + 1 : activeGame.index + 1;
    const total = activeGame.type === 'higher' ? Math.max(0, activeGame.deck.length - 1) : activeGame.deck.length;
    return `<div class="game-round-count">${number(current)} / ${number(total)}</div>`;
  }

  function gameNextButton(label) {
    return `<button type="button" class="game-next-round" id="gameNextRound">${label || 'Next'} <span>→</span></button>`;
  }

  function gameFinishedMarkup(type) {
    const title = type === 'higher' ? 'Higher or Lower' : type === 'whoMore' ? 'Who Says It More?' : 'Complete the Phrase';
    return `<div class="game-finished">
      <span class="game-finished-heart">♥</span>
      <h3>That's all of them.</h3>
      <p>You've reached the end of this game.</p>
      <button type="button" class="game-next-round" id="gameReplay">Play again <span>↻</span></button>
      <button type="button" class="game-secondary" id="gameBackToList">Back to all games</button>
    </div>`;
  }

  function attachGameNext(stage) {
    const button = $('#gameNextRound', stage);
    if (button) button.addEventListener('click', () => {
      if (activeGame.type === 'higher') {
        activeGame.champion = activeGame.pendingChampion || activeGame.champion;
        activeGame.challengerIndex += 1;
        activeGame.roundIndex += 1;
        activeGame.pendingChampion = null;
      } else {
        activeGame.index += 1;
      }
      renderActiveGameRound();
    });
  }

  function renderActiveGameRound() {
    if (!activeGame) return;
    const stage = $('#gameStage');
    const body = $('.game-round-body', stage);
    const gameIsFinished = activeGame.type === 'higher'
      ? activeGame.challengerIndex >= activeGame.deck.length
      : activeGame.index >= activeGame.deck.length;
    if (gameIsFinished) {
      body.innerHTML = gameFinishedMarkup(activeGame.type);
      $('#gameReplay', stage)?.addEventListener('click', () => openGame(activeGame.type));
      $('#gameBackToList', stage)?.addEventListener('click', () => {
        stage.classList.add('hidden');
        $('#gamesHome').classList.remove('hidden');
        activeGame = null;
      });
      return;
    }

    activeGame.answered = false;
    const S = senders();
    if (activeGame.type === 'higher') {
      const left = activeGame.champion;
      const right = activeGame.deck[activeGame.challengerIndex];
      const countFor = entry => S.reduce((sum, sender) => sum + Number(entry.counts?.[sender] || 0), 0);
      const leftCount = countFor(left);
      const rightCount = countFor(right);
      const topCount = Math.max(leftCount, rightCount);
      body.innerHTML = `${gameQuestionCounter()}
        <p class="game-round-question">Which word did we use more?</p>
        <div class="game-choices game-choices-vertical">
          <button type="button" class="game-choice" data-side="left"><span class="game-big-word">${esc(left.word)}</span></button>
          <button type="button" class="game-choice" data-side="right"><span class="game-big-word">${esc(right.word)}</span></button>
        </div>
        <div class="game-next-wrap hidden" id="gameNextWrap">${gameNextButton('Next word')}</div>`;
      $$('[data-side]', body).forEach(button => button.addEventListener('click', () => {
        if (activeGame.answered) return;
        activeGame.answered = true;
        // The winner carries forward. On a tie, both choices are highlighted
        // and one becomes the next challenger champion so the ladder keeps moving.
        activeGame.pendingChampion = rightCount > leftCount
          ? right
          : leftCount > rightCount
            ? left
            : (Math.random() < 0.5 ? right : left);
        $$('[data-side]', body).forEach(choice => {
          const count = choice.dataset.side === 'left' ? leftCount : rightCount;
          const correct = count === topCount;
          choice.classList.toggle('is-correct', correct);
          choice.classList.toggle('is-chosen', choice === button);
          choice.disabled = true;
          const label = $('.game-big-word', choice);
          label.insertAdjacentHTML('afterend', `<span class="game-choice-count">${number(count)}</span>`);
        });
        $('#gameNextWrap', body).classList.remove('hidden');
        attachGameNext(stage);
      }));
      return;
    }

    const item = activeGame.deck[activeGame.index];
    if (activeGame.type === 'whoMore') {
      const itemCounts = S.map(sender => ({ sender, count: Number(item.counts?.[sender] || 0) }));
      const topCount = Math.max(...itemCounts.map(row => row.count));
      body.innerHTML = `${gameQuestionCounter()}
        <p class="game-round-question">Who said this word more often?</p>
        <div class="game-big-word">${esc(item.word)}</div>
        <div class="game-choices game-choices-vertical">${itemCounts.map(row => `<button type="button" class="game-choice" data-sender="${esc(row.sender)}"><span class="game-person-label">${esc(row.sender)}</span></button>`).join('')}</div>
        <div class="game-next-wrap hidden" id="gameNextWrap">${gameNextButton('Next word')}</div>`;
      $$('[data-sender]', body).forEach(button => button.addEventListener('click', () => {
        if (activeGame.answered) return;
        activeGame.answered = true;
        itemCounts.forEach(row => {
          const choice = $$('[data-sender]', body).find(element => element.dataset.sender === row.sender);
          if (!choice) return;
          choice.classList.toggle('is-correct', row.count === topCount);
          choice.classList.toggle('is-chosen', choice === button);
          choice.disabled = true;
          choice.insertAdjacentHTML('beforeend', `<span class="game-choice-count">${number(row.count)}</span>`);
        });
        $('#gameNextWrap', body).classList.remove('hidden');
        attachGameNext(stage);
      }));
      return;
    }

    if (activeGame.type === 'complete') {
      const candidate = item;
      const options = shuffled(candidate.options || []);
      const highest = Math.max(0, ...options.map(option => Number(option.count || 0)));
      const hasAnyOccurrence = options.some(option => Number(option.count || 0) > 0);
      body.innerHTML = `${gameQuestionCounter()}
        <p class="game-round-question">Choose the ending we used most often.</p>
        <div class="kahoot-question">${esc(candidate.prefix)} <span>…</span></div>
        <div class="kahoot-grid ${options.length === 2 ? 'kahoot-grid-two' : ''}">${options.map((option, index) => `<button type="button" class="kahoot-option kahoot-${index + 1}" data-option="${index}"><span class="kahoot-letter">${String.fromCharCode(65 + index)}</span><strong>${esc(option.text)}</strong></button>`).join('')}</div>
        <div class="game-next-wrap hidden" id="gameNextWrap">${gameNextButton('Next phrase')}</div>`;
      $$('.kahoot-option', body).forEach(button => button.addEventListener('click', () => {
        if (activeGame.answered) return;
        activeGame.answered = true;
        options.forEach((option, index) => {
          const choice = $(`[data-option="${index}"]`, body);
          const count = Number(option.count || 0);
          if (hasAnyOccurrence && count === highest) choice.classList.add('is-correct');
          choice.classList.toggle('is-chosen', index === Number(button.dataset.option));
          choice.disabled = true;
          choice.insertAdjacentHTML('beforeend', `<span class="kahoot-count">${number(count)}</span>`);
        });
        $('#gameNextWrap', body).classList.remove('hidden');
        attachGameNext(stage);
      }));
    }
  }

  function openGame(type) {
    activeGame = null;
    const sourceWords = DATA.games?.word_duels || [];
    let deck = [];
    if (type === 'higher') {
      // Build a rising ladder: rare words appear first and the most-used words
      // are saved for later rounds. The current winner stays in play against
      // the next, progressively more-used challenger.
      const validWords = sourceWords.filter(item => item.word?.length >= 2);
      const countFor = entry => senders().reduce((sum, sender) => sum + Number(entry.counts?.[sender] || 0), 0);
      const frequencyGroups = new Map();
      validWords.forEach(entry => {
        const count = countFor(entry);
        if (!frequencyGroups.has(count)) frequencyGroups.set(count, []);
        frequencyGroups.get(count).push(entry);
      });
      deck = [...frequencyGroups.keys()].sort((a, b) => a - b)
        .flatMap(count => shuffled(frequencyGroups.get(count)));
    } else if (type === 'whoMore') {
      // Include the complete same curated vocabulary, including terms with zero uses.
      deck = shuffled(sourceWords.filter(item => item.word?.length >= 2));
    } else if (type === 'complete') {
      deck = shuffled(DATA.games?.phrase_completions || []);
    }

    if (!deck.length) {
      gameStage(type === 'higher' ? 'Higher or Lower' : type === 'whoMore' ? 'Who Says It More?' : 'Complete the Phrase', '', '<p class="empty-game">There are no questions available yet.</p>');
      return;
    }
    activeGame = type === 'higher'
      ? { type, deck, champion: deck[0], challengerIndex: 1, roundIndex: 0, pendingChampion: null, answered: false }
      : { type, deck, index: 0, answered: false };
    const title = type === 'higher' ? 'Higher or Lower' : type === 'whoMore' ? 'Who Says It More?' : 'Complete the Phrase';
    const prompt = type === 'higher' ? 'COMPARE THE WORDS' : type === 'whoMore' ? 'WHO USED THIS MORE OFTEN?' : 'FINISH THE PHRASE';
    const stage = gameStage(title, prompt, '');
    renderActiveGameRound();
  }

  function showWrapped(data) {
    DATA = data;
    slides = buildSlides();
    $('#storyShell').classList.remove('hidden');
    $('#loading').classList.add('hidden');
    renderSlide();
  }

  function showUploadPanel() {
    $('#loadingMessage').classList.add('hidden');
    $('#uploadPanel').classList.remove('hidden');
  }

  function showMissingStaticData() {
    const message = $('#loadingMessage');
    const upload = $('#uploadPanel');
    if (upload) upload.classList.add('hidden');
    if (message) {
      message.innerHTML = `
        <span class="loading-heart">♥</span>
        <p>This Wrapped is not ready yet.</p>
        <small>Ask the person who created it to publish the prepared site files.</small>`;
      message.classList.remove('hidden');
    }
  }

  async function uploadChatOnce() {
    const input = $('#chatFile');
    const button = $('#uploadChatButton');
    const status = $('#uploadStatus');
    const file = input?.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt')) {
      status.textContent = 'Please choose the .txt export from WhatsApp.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Building your Wrapped…';
    try {
      const chat = await file.text();
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat })
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Could not analyze this export.');
      status.textContent = 'Your Wrapped is ready.';
      showWrapped(result.data);
    } catch (error) {
      status.textContent = error.message || 'Something went wrong. Please try again.';
      button.disabled = false;
    }
  }

  async function loadData() {
    try {
      const response = await fetch('wrapped_data.json', { cache: 'no-store' });
      if (!response.ok) {
        if (document.body.dataset.staticSite === 'true') showMissingStaticData();
        else showUploadPanel();
        return;
      }
      const data = await response.json();
      showWrapped(data);
    } catch (error) {
      if (document.body.dataset.staticSite === 'true') showMissingStaticData();
      else showUploadPanel();
    }
  }

  $('#chatFile').addEventListener('change', () => {
    const file = $('#chatFile').files?.[0];
    $('#chatFileName').textContent = file ? file.name : 'Choose a WhatsApp chat';
    $('#uploadChatButton').disabled = !file;
    $('#uploadStatus').textContent = '';
  });
  $('#uploadChatButton').addEventListener('click', uploadChatOnce);

  $('#prevSlide').addEventListener('click', previousSlide);
  $('#nextSlide').addEventListener('click', nextSlide);
  $('#backToWrapped').addEventListener('click', returnToWrapped);
  document.addEventListener('keydown', event => {
    if ($('#storyShell').classList.contains('hidden')) return;
    if (event.key === 'ArrowRight') nextSlide();
    if (event.key === 'ArrowLeft') previousSlide();
  });
  $('#storyContent').addEventListener('touchstart', event => {
    touchStartX = event.changedTouches[0].clientX;
    touchStartY = event.changedTouches[0].clientY;
  }, { passive: true });
  $('#storyContent').addEventListener('touchend', event => {
    if (touchStartX === null) return;
    const dx = event.changedTouches[0].clientX - touchStartX;
    const dy = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) nextSlide(); else previousSlide();
    }
    touchStartX = touchStartY = null;
  }, { passive: true });

  loadData();
})();
