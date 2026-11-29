const mineflayer = require('mineflayer');
const http = require('http');
const fs = require('fs');
const path = require('path');

const HOST = 'Eddie-9c1k.aternos.me';
const PORT = 52063;
const USERNAME = 'Jason';

const STAY_MS = 1800 * 1000;  // time spent on the server
const AWAY_MS = 1800 * 1000;  // time spent offline before rejoining
const RETRY_MS = 30 * 1000;   // retry delay if the connection drops unexpectedly

const WEB_PORT = process.env.PORT || 3000;
// Hosts like Render set PORT and need 0.0.0.0; locally the page stays on this device only
const WEB_HOST = process.env.WEB_HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => Math.random() * (max - min) + min;

// ---------- shared state (served to the status page) ----------
const state = {
  status: 'starting', // joining | online | leaving | offline
  action: '-',
  sessions: 0,
  joinedAt: null,
  leaveAt: null,
  offlineAt: null,
  rejoinAt: null,
  reason: '',
  log: [],
  server: `${HOST}:${PORT}`,
  username: USERNAME,
};

function log(msg) {
  console.log(`[${USERNAME}] ${msg}`);
  state.log.push({ t: Date.now(), msg });
  if (state.log.length > 20) state.log.shift();
}

// ---------- status web page ----------
const web = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ...state, now: Date.now() }));
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(__dirname, 'status.html')));
  }
});
web.on('error', (e) => console.log(`Status page failed: ${e.message}`));
web.listen(WEB_PORT, WEB_HOST, () => console.log(`Status page: http://localhost:${WEB_PORT}`));

// On Render, ping our own public URL so the free instance isn't spun down after 15 min idle
if (process.env.RENDER_EXTERNAL_URL) {
  setInterval(() => {
    fetch(`${process.env.RENDER_EXTERNAL_URL}/status`).catch(() => {});
  }, 10 * 60 * 1000);
}

// ---------- human-like behaviour ----------
async function hop(bot) {
  bot.setControlState('jump', true);
  await sleep(rand(150, 300));
  bot.setControlState('jump', false);
}

async function turn(bot) {
  await bot.look(rand(0, Math.PI * 2), rand(-0.4, 0.4));
}

async function wander(bot, isOnline) {
  while (isOnline()) {
    try {
      const roll = Math.random();

      if (roll < 0.35) {            // walk
        state.action = 'Walking';
        await turn(bot);
        bot.setControlState('forward', true);
        await sleep(rand(1000, 4000));
        if (Math.random() < 0.4) await hop(bot);
      } else if (roll < 0.55) {     // run
        state.action = 'Running';
        await turn(bot);
        bot.setControlState('forward', true);
        bot.setControlState('sprint', true);
        await sleep(rand(1500, 4000));
        if (Math.random() < 0.5) await hop(bot);
      } else if (roll < 0.7) {      // jump on the spot
        state.action = 'Jumping';
        await hop(bot);
      } else if (roll < 0.9) {      // look around
        state.action = 'Looking around';
        await turn(bot);
      } else {                      // stand idle
        state.action = 'Standing still';
      }

      bot.clearControlStates();
      await sleep(rand(500, 3000)); // short human-like pause
    } catch {
      break;
    }
  }
}

// ---------- join / leave loop ----------
function join() {
  log(`joining ${HOST}:${PORT}...`);
  state.status = 'joining';
  state.offlineAt = null;
  state.rejoinAt = null;

  const bot = mineflayer.createBot({
    host: HOST,
    port: PORT,
    username: USERNAME,
    auth: 'offline', // for cracked / offline-mode servers
  });

  let online = false;
  let leaving = false;
  let timer;

  bot.once('spawn', () => {
    online = true;
    state.status = 'online';
    state.sessions++;
    state.joinedAt = Date.now();
    state.leaveAt = state.joinedAt + STAY_MS;
    state.reason = '';
    log('joined');

    timer = setTimeout(() => {
      leaving = true;
      state.status = 'leaving';
      log(`leaving for ${AWAY_MS / 1000}s`);
      bot.quit();
    }, STAY_MS);

    wander(bot, () => online);
  });

  bot.on('kicked', (reason) =>
    log(`kicked: ${typeof reason === 'string' ? reason : JSON.stringify(reason)}`));
  bot.on('error', (err) => log(`error: ${err.message}`));

  bot.once('end', () => {
    online = false;
    clearTimeout(timer);
    const wait = leaving ? AWAY_MS : RETRY_MS;
    state.status = 'offline';
    state.action = '-';
    state.joinedAt = null;
    state.leaveAt = null;
    state.offlineAt = Date.now();
    state.rejoinAt = state.offlineAt + wait;
    state.reason = leaving ? 'Scheduled break' : 'Connection lost, retrying';
    log(`offline, rejoining in ${wait / 1000}s`);
    setTimeout(join, wait);
  });
}

join();
