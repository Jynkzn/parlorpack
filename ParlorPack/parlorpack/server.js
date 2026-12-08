// Parlor Pack - three party games in one zero-dependency Node server.
//   Bluffsy         fake-answer bluffing
//   Spin Cycle      twist other players' answers with headlines
//   Fangs & Flirts  secret monsters, private chats, nightly dates
// Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 8;

const rooms = {};
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const id = () => crypto.randomBytes(6).toString('hex');
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function newCode() {
  let c;
  do { c = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join(''); } while (rooms[c]);
  return c;
}
const pids = (room) => Object.keys(room.players);
const nameOf = (room, pid) => room.players[pid].name;

/* ------------------------------------------------------------------ */
/* Shared room machinery                                              */
/* ------------------------------------------------------------------ */
function view(room, pid) {
  const G = GAMES[room.game];
  const live = room.phase !== 'lobby';
  const v = {
    code: room.code, phase: room.phase, game: room.game, deadline: room.deadline,
    players: Object.entries(room.players).map(([i, p]) => ({ id: i, name: p.name, score: p.score, done: live ? !!G.done(room, i) : false })),
  };
  if (!live) v.games = Object.entries(GAMES).map(([k, g]) => ({ id: k, name: g.name, min: g.min, blurb: g.blurb }));
  if (pid) {
    const me = room.players[pid];
    v.me = me ? { id: pid, name: me.name, score: me.score } : null;
    v.submitted = live ? !!G.done(room, pid) : false;
  }
  if (live) G.view(room, pid, v);
  return v;
}

function broadcast(room) {
  for (const c of room.clients) c.res.write('data: ' + JSON.stringify(view(room, c.pid)) + '\n\n');
}

function setPhase(room, phase, seconds) {
  clearTimeout(room.timer);
  room.phase = phase;
  room.deadline = seconds ? Date.now() + seconds * 1000 : null;
  if (seconds) room.timer = setTimeout(() => advance(room), seconds * 1000);
  broadcast(room);
}

function advance(room) {
  if (room.phase !== 'lobby') GAMES[room.game].advance(room);
}

// After a player acts: move on if everybody has finished this phase.
function checkAll(room) {
  const G = GAMES[room.game];
  if (pids(room).every((p) => G.done(room, p))) advance(room); else broadcast(room);
}

function act(room, b) {
  const isHost = b.token === room.token;
  const G = GAMES[room.game];
  switch (b.type) {
    case 'game':
      if (!isHost || room.phase !== 'lobby') return { error: 'Not allowed' };
      if (!GAMES[b.game]) return { error: 'Unknown game' };
      room.game = b.game; broadcast(room); return {};
    case 'start':
      if (!isHost) return { error: 'Not host' };
      if (!['lobby', 'final'].includes(room.phase)) return { error: 'Already running' };
      if (pids(room).length < G.min) return { error: G.name + ' needs at least ' + G.min + ' players' };
      room.g = {}; G.start(room); return {};
    case 'lobby':
      if (!isHost) return { error: 'Not host' };
      room.g = {}; setPhase(room, 'lobby', 0); return {};
    case 'skip':
      if (!isHost) return { error: 'Not host' };
      if (room.deadline) advance(room);
      return {};
    case 'next':
      if (!isHost) return { error: 'Not host' };
      if (G.next) G.next(room);
      return {};
  }
  if (!room.players[b.id]) return { error: 'Unknown player' };
  if (room.phase === 'lobby') return { error: 'Game has not started' };
  return G.act(room, b) || { error: 'Unknown action' };
}

/* ------------------------------------------------------------------ */
/* Game 1: Bluffsy                                                    */
/* ------------------------------------------------------------------ */
const BLUFF_QS = [
  ['An octopus has ___ hearts.', 'three'],
  ['A group of flamingos is called a ___.', 'flamboyance'],
  ['Technically, a banana is classed as a ___.', 'berry'],
  ['The national animal of Scotland is the ___.', 'unicorn'],
  ['Wombats are famous for producing ___-shaped droppings.', 'cube'],
  ['A day on Venus is longer than a Venus ___.', 'year'],
  ['Sharks existed on Earth before ___ did.', 'trees'],
  ['Cleopatra lived closer in time to the ___ than to the building of the Great Pyramid.', 'moon landing'],
  ['A cow has ___ stomach compartments.', 'four'],
  ['The Eiffel Tower grows taller in the ___ because metal expands in the heat.', 'summer'],
  ['Honey found in ancient ___ tombs was still edible after thousands of years.', 'Egyptian'],
  ['The only letter that does not appear in any US state name is ___.', 'Q'],
];

function bluffRound(room) {
  const g = room.g;
  g.q = g.questions[g.round];
  g.lies = {}; g.picks = {}; g.choices = []; g.reveal = null; g.delta = {};
  setPhase(room, 'lies', 60);
}
function bluffToPicks(room) {
  const g = room.g;
  const map = {};
  for (const [pid, text] of Object.entries(g.lies)) {
    const k = norm(text);
    (map[k] = map[k] || { text, authors: [], truth: false }).authors.push(pid);
  }
  g.choices = shuffle([...Object.values(map), { text: g.q[1], authors: [], truth: true }]);
  if (g.choices.length < 2) return bluffToReveal(room);
  setPhase(room, 'picks', 30);
}
function bluffToReveal(room) {
  const g = room.g;
  const mult = g.round === g.total - 1 ? 2 : 1;
  g.delta = {};
  g.reveal = g.choices.map((c) => ({ text: c.text, truth: c.truth, authors: c.authors.map((p) => nameOf(room, p)), pickers: [] }));
  for (const [pid, idx] of Object.entries(g.picks)) {
    const c = g.choices[idx];
    g.reveal[idx].pickers.push(nameOf(room, pid));
    if (c.truth) g.delta[pid] = (g.delta[pid] || 0) + 500 * mult;
    else for (const a of c.authors) g.delta[a] = (g.delta[a] || 0) + 250 * mult;
  }
  for (const [pid, d] of Object.entries(g.delta)) room.players[pid].score += d;
  setPhase(room, 'reveal', 0);
}

const bluffsy = {
  name: 'Bluffsy', min: 2,
  blurb: 'Write fake answers to trivia, then spot the real one.',
  start(room) {
    for (const p of Object.values(room.players)) p.score = 0;
    const g = room.g = { questions: shuffle(BLUFF_QS).slice(0, 5), round: 0 };
    g.total = g.questions.length;
    bluffRound(room);
  },
  done(room, pid) {
    const g = room.g;
    return room.phase === 'lies' ? pid in g.lies : room.phase === 'picks' ? pid in g.picks : false;
  },
  advance(room) {
    if (room.phase === 'lies') bluffToPicks(room);
    else if (room.phase === 'picks') bluffToReveal(room);
  },
  next(room) {
    const g = room.g;
    if (room.phase !== 'reveal') return;
    g.round++;
    if (g.round >= g.total) { g.q = null; g.delta = {}; setPhase(room, 'final', 0); } else bluffRound(room);
  },
  view(room, pid, v) {
    const g = room.g;
    v.g = { round: g.round + 1, total: g.total, multiplier: g.round === g.total - 1 ? 2 : 1, prompt: g.q ? g.q[0] : null };
    if (pid) v.g.delta = g.delta[pid] || 0;
    if (room.phase === 'picks') v.g.choices = g.choices.map((c) => ({ text: c.text, mine: !!pid && c.authors.includes(pid) }));
    if (room.phase === 'reveal') v.g.reveal = g.reveal;
  },
  act(room, b) {
    const g = room.g;
    if (b.type === 'lie') {
      if (room.phase !== 'lies') return { error: 'Not accepting answers' };
      const text = clean(b.text, 40);
      if (!text) return { error: 'Type something!' };
      if (norm(text) === norm(g.q[1])) return { error: "That's the real answer! Think of a fake one." };
      g.lies[b.id] = text;
      checkAll(room); return {};
    }
    if (b.type === 'pick') {
      if (room.phase !== 'picks') return { error: 'Not picking now' };
      const c = g.choices[b.idx];
      if (!c) return { error: 'Bad choice' };
      if (c.authors.includes(b.id)) return { error: "You can't pick your own lie!" };
      g.picks[b.id] = b.idx;
      checkAll(room); return {};
    }
  },
};

/* ------------------------------------------------------------------ */
/* Game 2: Spin Cycle                                                 */
/* ------------------------------------------------------------------ */
const SPIN_PROMPTS = [
  'Something you would find in a haunted kitchen',
  'A terrible name for a pet goldfish',
  'Something you should never say to a judge',
  'The worst ingredient in a smoothie',
  'A surprising thing to find in a sock drawer',
  'What your cat is secretly planning',
  'Something a pirate would complain about',
  'A bad slogan for a dentist',
  'The last thing you want to hear from your pilot',
  'A fancy word for mud',
  'Something to bring to a knife fight',
  'A hobby nobody should be proud of',
  'The most awkward thing to yell in a library',
  'Something grandma keeps in her purse',
  'A bad name for a rock band',
  "Your robot butler's most annoying habit",
  'A rumor you would spread about the moon',
  'An unexpected ice cream topping',
  "A dinosaur's biggest regret",
  'Something you regret putting on a birthday cake',
];
const SPIN_ANGLES = [
  'Make it sound like a terrifying warning',
  'Make it sound like a heartwarming news story',
  'Make it sound like a terrible movie pitch',
  'Make it sound like an official government notice',
  'Make it sound like a dating profile',
  'Make it sound like the worst advice ever',
  'Make it sound like a conspiracy theory',
  'Make it sound like a luxury product ad',
  'Make it sound like a breakup text',
  'Make it sound like a nature documentary',
];

const spinSlots = (g, pid) => g.frames.map((f, i) => (f.includes(pid) ? i : -1)).filter((i) => i >= 0);

function spinNextMatch(room) {
  const g = room.g;
  g.cur++;
  if (g.cur >= g.order.length) return setPhase(room, 'final', 0);
  g.votes = {}; g.opts = shuffle([0, 1]);
  setPhase(room, 'vote', 25);
}
function spinResult(room) {
  const g = room.g, s = g.cur, author = g.order[s];
  const tally = [0, 0];
  for (const idx of Object.values(g.votes)) tally[idx]++;
  const total = tally[0] + tally[1];
  const options = g.opts.map((k, j) => {
    const f = g.frames[s][k], c = tally[j];
    const pts = c * 100 + (total >= 2 && c === total ? 200 : 0);
    room.players[f].score += pts;
    return { name: nameOf(room, f), text: g.spins[s][f], votes: c, points: pts };
  });
  g.result = { author: nameOf(room, author), prompt: g.prompts[author], answer: g.answers[author], angle: g.angles[s], options, unanimous: total >= 2 && options.some((o) => o.votes === total) };
  setPhase(room, 'result', 9);
}

const spin = {
  name: 'Spin Cycle', min: 3,
  blurb: 'Answer a prompt, then twist everyone else’s answers with headlines.',
  start(room) {
    const ids = shuffle(pids(room)), n = ids.length, prompts = shuffle(SPIN_PROMPTS);
    const g = room.g = { order: ids, prompts: {}, answers: {}, angles: shuffle(SPIN_ANGLES), frames: [], spins: [], cur: -1, votes: {}, opts: [], result: null };
    ids.forEach((p, i) => { g.prompts[p] = prompts[i]; room.players[p].score = 0; });
    // answer i is framed by the next two players in the circle
    for (let i = 0; i < n; i++) { g.frames.push([ids[(i + 1) % n], ids[(i + 2) % n]]); g.spins.push({}); }
    setPhase(room, 'answer', 60);
  },
  done(room, pid) {
    const g = room.g;
    if (room.phase === 'answer') return pid in g.answers;
    if (room.phase === 'spin') return spinSlots(g, pid).every((s) => pid in g.spins[s]);
    if (room.phase === 'vote') return g.frames[g.cur].includes(pid) || pid in g.votes;
    return false;
  },
  advance(room) {
    const g = room.g;
    if (room.phase === 'answer') {
      for (const p of pids(room)) if (!(p in g.answers)) g.answers[p] = '(no answer)';
      setPhase(room, 'spin', 75);
    } else if (room.phase === 'spin') {
      g.frames.forEach((fr, s) => fr.forEach((f) => { if (!(f in g.spins[s])) g.spins[s][f] = '(no headline)'; }));
      spinNextMatch(room);
    } else if (room.phase === 'vote') spinResult(room);
    else if (room.phase === 'result') spinNextMatch(room);
  },
  next(room) { if (room.phase === 'result') spinNextMatch(room); },
  view(room, pid, v) {
    const g = room.g, n = g.order.length;
    v.g = { n };
    if (room.phase === 'answer' && pid) v.g.prompt = g.prompts[pid];
    if (room.phase === 'spin' && pid) {
      v.g.tasks = spinSlots(g, pid).map((s) => ({ slot: s, answer: g.answers[g.order[s]], angle: g.angles[s], text: g.spins[s][pid] || null }));
    }
    if (room.phase === 'vote' || room.phase === 'result') { v.g.match = g.cur + 1; v.g.of = n; }
    if (room.phase === 'vote') {
      const s = g.cur;
      v.g.answer = g.answers[g.order[s]];
      v.g.angle = g.angles[s];
      v.g.options = g.opts.map((k) => ({ text: g.spins[s][g.frames[s][k]] }));
      v.g.framer = pid ? g.frames[s].includes(pid) : false;
    }
    if (room.phase === 'result') v.g.result = g.result;
  },
  act(room, b) {
    const g = room.g;
    if (b.type === 'answer') {
      if (room.phase !== 'answer') return { error: 'Not accepting answers' };
      const text = clean(b.text, 60);
      if (!text) return { error: 'Type something!' };
      g.answers[b.id] = text;
      checkAll(room); return {};
    }
    if (b.type === 'spin') {
      if (room.phase !== 'spin') return { error: 'Not spinning now' };
      const slot = Number(b.slot);
      if (!Number.isInteger(slot) || !g.frames[slot] || !g.frames[slot].includes(b.id)) return { error: 'Not your task' };
      const text = clean(b.text, 70);
      if (!text) return { error: 'Write a headline!' };
      g.spins[slot][b.id] = text;
      checkAll(room); return {};
    }
    if (b.type === 'vote') {
      if (room.phase !== 'vote') return { error: 'Not voting now' };
      if (g.frames[g.cur].includes(b.id)) return { error: 'You wrote one of these!' };
      if (b.idx !== 0 && b.idx !== 1) return { error: 'Bad choice' };
      g.votes[b.id] = b.idx;
      checkAll(room); return {};
    }
  },
};

/* ------------------------------------------------------------------ */
/* Game 3: Fangs & Flirts                                             */
/* ------------------------------------------------------------------ */
// Humans try to pair up safely and unmask the monsters. Each night everyone
// picks a date. A monster eats whoever it dates, unless that person is in a
// mutual match with a fellow human. Each day the group votes to banish a suspect.
const MON_TYPES = ['Vampire', 'Werewolf', 'Zombie', 'Mummy', 'Ghoul', 'Swamp Thing'];
const MAX_DMS = 8;

const aliveIds = (room) => pids(room).filter((p) => room.g.alive[p]);
const monstersAlive = (room) => aliveIds(room).filter((p) => room.g.role[p] === 'monster').length;
const humansAlive = (room) => aliveIds(room).filter((p) => room.g.role[p] === 'human').length;

function monsterCheckWin(room) {
  const g = room.g, m = monstersAlive(room), h = humansAlive(room);
  g.winner = m === 0 ? 'humans' : m >= h ? 'monsters' : null;
  if (g.winner) { setPhase(room, 'final', 0); return true; }
  return false;
}
function monsterMingle(room) {
  room.g.sent = {}; room.g.mingleDone = {};
  setPhase(room, 'mingle', 75);
}
function monsterNight(room) {
  const g = room.g, alive = aliveIds(room);
  g.match = {};
  for (const p of alive) { const t = g.dates[p]; if (t && g.alive[t] && g.dates[t] === p) g.match[p] = t; }
  const eaten = new Set();
  for (const m of alive.filter((p) => g.role[p] === 'monster')) {
    const t = g.dates[m];
    if (!t || !g.alive[t] || g.role[t] !== 'human') continue;
    const partner = g.match[t];
    if (!(partner && g.role[partner] === 'human')) eaten.add(t);
  }
  for (const t of eaten) g.alive[t] = false;
  g.eaten = [...eaten];
  setPhase(room, 'night', 0);
}
function monsterVote(room) {
  const g = room.g, tally = {}, voters = {};
  for (const [v, t] of Object.entries(g.votes)) {
    if (!t) continue;
    tally[t] = (tally[t] || 0) + 1;
    (voters[t] = voters[t] || []).push(nameOf(room, v));
  }
  const rows = Object.keys(tally).map((t) => ({ id: t, name: nameOf(room, t), votes: tally[t], voters: voters[t] })).sort((a, b) => b.votes - a.votes);
  let out = null;
  if (rows.length && (rows.length === 1 || rows[0].votes > rows[1].votes)) out = rows[0].id;
  g.banish = { rows: rows.map(({ id: _id, ...r }) => r), out: null };
  if (out) {
    g.alive[out] = false;
    g.banish.out = { name: nameOf(room, out), role: g.role[out], type: g.type[out] || null };
  }
  setPhase(room, 'banish', 0);
}

const monster = {
  name: 'Fangs & Flirts', min: 4,
  blurb: 'Secret monsters hide among you. Chat, date, and banish.',
  start(room) {
    const ids = shuffle(pids(room));
    const nMon = ids.length >= 7 ? 2 : 1, types = shuffle(MON_TYPES);
    const g = room.g = { role: {}, type: {}, alive: {}, night: 1, msgs: {}, sent: {}, mingleDone: {}, ready: {}, dates: {}, votes: {}, match: {}, eaten: [], banish: null, winner: null };
    ids.forEach((p, i) => {
      g.role[p] = i < nMon ? 'monster' : 'human';
      if (i < nMon) g.type[p] = types[i];
      g.alive[p] = true; g.msgs[p] = [];
      room.players[p].score = 0;
    });
    setPhase(room, 'roles', 30);
  },
  done(room, pid) {
    const g = room.g;
    if (!g.alive[pid]) return true;
    if (room.phase === 'roles') return !!g.ready[pid];
    if (room.phase === 'mingle') return !!g.mingleDone[pid];
    if (room.phase === 'dates') return pid in g.dates;
    if (room.phase === 'vote') return pid in g.votes;
    return false;
  },
  advance(room) {
    const g = room.g;
    if (room.phase === 'roles') monsterMingle(room);
    else if (room.phase === 'mingle') { g.dates = {}; setPhase(room, 'dates', 30); }
    else if (room.phase === 'dates') monsterNight(room);
    else if (room.phase === 'vote') monsterVote(room);
  },
  next(room) {
    const g = room.g;
    if (room.phase === 'night') {
      if (monsterCheckWin(room)) return;
      g.votes = {}; setPhase(room, 'vote', 45);
    } else if (room.phase === 'banish') {
      if (monsterCheckWin(room)) return;
      g.night++; g.dates = {}; g.match = {}; g.eaten = [];
      monsterMingle(room);
    }
  },
  view(room, pid, v) {
    const g = room.g;
    v.players.forEach((p) => { p.alive = !!g.alive[p.id]; });
    const o = v.g = { night: g.night, alive: aliveIds(room).length, monsters: Object.values(g.role).filter((r) => r === 'monster').length };
    if (room.phase === 'night') o.eaten = g.eaten.map((p) => nameOf(room, p));
    if (room.phase === 'banish') o.banish = g.banish;
    if (room.phase === 'final') {
      o.winner = g.winner;
      o.roles = pids(room).map((p) => ({ name: nameOf(room, p), role: g.role[p], type: g.type[p] || null, alive: !!g.alive[p] }));
    }
    if (pid) {
      o.me = { alive: !!g.alive[pid], role: g.role[pid], type: g.type[pid] || null };
      if (g.role[pid] === 'monster') o.mates = pids(room).filter((p) => p !== pid && g.role[p] === 'monster').map((p) => nameOf(room, p));
      o.targets = aliveIds(room).filter((p) => p !== pid).map((p) => ({ id: p, name: nameOf(room, p) }));
      o.msgs = g.msgs[pid];
      o.sentLeft = MAX_DMS - (g.sent[pid] || 0);
      o.date = g.dates[pid] || null;
      if (room.phase === 'night') {
        o.match = g.match[pid] ? nameOf(room, g.match[pid]) : null;
        o.eatenTonight = g.eaten.includes(pid);
      }
    }
  },
  act(room, b) {
    const g = room.g, pid = b.id;
    if (!g.alive[pid]) return { error: "You're out of the game" };
    const target = () => (b.to && b.to !== pid && g.alive[b.to] ? b.to : null);
    if (b.type === 'ready') {
      if (room.phase !== 'roles') return { error: 'Too late' };
      g.ready[pid] = true; checkAll(room); return {};
    }
    if (b.type === 'dm') {
      if (room.phase !== 'mingle') return { error: 'Chat is closed' };
      const to = target(), text = clean(b.text, 80);
      if (!to) return { error: 'Pick someone still in the game' };
      if (!text) return { error: 'Type a message' };
      if ((g.sent[pid] || 0) >= MAX_DMS) return { error: 'No messages left tonight' };
      g.sent[pid] = (g.sent[pid] || 0) + 1;
      g.msgs[pid].push({ with: to, dir: 'out', text, night: g.night });
      g.msgs[to].push({ with: pid, dir: 'in', text, night: g.night });
      broadcast(room); return {};
    }
    if (b.type === 'mingle_done') {
      if (room.phase !== 'mingle') return { error: 'Too late' };
      g.mingleDone[pid] = true; checkAll(room); return {};
    }
    if (b.type === 'date') {
      if (room.phase !== 'dates') return { error: 'Not date time' };
      const to = target();
      if (!to) return { error: 'Pick someone still in the game' };
      if (pid in g.dates) return { error: 'You already picked a date' };
      g.dates[pid] = to; checkAll(room); return {};
    }
    if (b.type === 'vote') {
      if (room.phase !== 'vote') return { error: 'Not voting now' };
      let to = null;
      if (b.to !== 'skip') { to = target(); if (!to) return { error: 'Pick someone still in the game' }; }
      if (pid in g.votes) return { error: 'You already voted' };
      g.votes[pid] = to; checkAll(room); return {};
    }
  },
};

const GAMES = { bluffsy, spin, monster };

/* ------------------------------------------------------------------ */
/* HTTP                                                               */
/* ------------------------------------------------------------------ */
function readJson(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } });
  });
}
const send = (res, obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const page = (res, file) => fs.readFile(path.join(__dirname, file), (e, d) => {
  if (e) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(d);
});

http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && (url === '/' || url === '/host')) return page(res, 'host.html');
  if (req.method === 'GET' && url === '/play') return page(res, 'play.html');

  if (req.method === 'POST' && url === '/api/create') {
    const code = newCode();
    rooms[code] = { code, token: id(), players: {}, clients: new Set(), game: 'bluffsy', phase: 'lobby', g: {}, deadline: null, timer: null };
    return send(res, { code, token: rooms[code].token });
  }
  if (req.method === 'POST' && url === '/api/join') {
    const b = await readJson(req);
    const room = rooms[String(b.code || '').toUpperCase()];
    if (!room) return send(res, { error: 'Room not found' }, 404);
    const name = clean(b.name, 12);
    if (!name) return send(res, { error: 'Enter a name' }, 400);
    if (room.phase !== 'lobby') return send(res, { error: 'Game already started' }, 400);
    if (pids(room).length >= MAX_PLAYERS) return send(res, { error: 'Room is full (8 max)' }, 400);
    if (Object.values(room.players).some((p) => p.name.toLowerCase() === name.toLowerCase())) return send(res, { error: 'Name taken' }, 400);
    const pid = id();
    room.players[pid] = { name, score: 0 };
    broadcast(room);
    return send(res, { id: pid, code: room.code });
  }
  if (req.method === 'POST' && url === '/api/act') {
    const b = await readJson(req);
    const room = rooms[String(b.code || '').toUpperCase()];
    if (!room) return send(res, { error: 'Room not found' }, 404);
    return send(res, act(room, b));
  }
  const m = url.match(/^\/api\/(events|state)\/([A-Za-z]{4})\/(\w+)$/);
  if (req.method === 'GET' && m) {
    const room = rooms[m[2].toUpperCase()];
    if (!room) return send(res, { error: 'Room not found' }, 404);
    const pid = m[3] === 'host' ? null : m[3];
    if (pid && !room.players[pid]) return send(res, { error: 'Unknown player' }, 404);
    if (m[1] === 'state') return send(res, view(room, pid));
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const client = { res, pid };
    room.clients.add(client);
    res.write('data: ' + JSON.stringify(view(room, pid)) + '\n\n');
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(ping); room.clients.delete(client); });
    return;
  }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, () => {
  const nets = Object.values(require('os').networkInterfaces()).flat().filter((n) => n.family === 'IPv4' && !n.internal);
  console.log('Parlor Pack running!\n  Host screen: http://localhost:' + PORT);
  nets.forEach((n) => console.log('  Players join: http://' + n.address + ':' + PORT + '/play'));
});
