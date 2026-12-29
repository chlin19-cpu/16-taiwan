const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (urlPath !== '/favicon.ico') {
        res.writeHead(404);
        res.end('Not Found');
      } else {
        res.writeHead(204);
        res.end();
      }
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// ==========================================
// 台灣 16 張麻將：伺服器權威核心引擎
// ==========================================
const TILE_NAMES = [
  '一萬','二萬','三萬','四萬','五萬','六萬','七萬','八萬','九萬',
  '一筒','二筒','三筒','四筒','五筒','六筒','七筒','八筒','九筒',
  '一條','二條','三條','四條','五條','六條','七條','八條','九條',
  '東','南','西','北','中','發','白'
];
const FLOWER_NAMES = ['', '春(1)', '夏(2)', '秋(3)', '冬(4)', '梅(5)', '蘭(6)', '竹(7)', '菊(8)'];

const DEFAULT_RULES = {
  baseScore: 100,
  taiScore: 20,
  hasFlower: true,
  allowLiKu: true,
  allowMultiRon: true,
  flowerKongTai: 2,
  ziYiSeTai: 8,
  strictPingHu: true,
  dealerRule: '2n+1',
};

function toCounts(tiles) {
  const c = new Array(34).fill(0);
  for (const t of tiles) if (t >= 0 && t < 34) c[t]++;
  return c;
}

function extractMelds(counts, current, results) {
  const first = counts.findIndex((c) => c > 0);
  if (first === -1) {
    results.push([...current]);
    return;
  }
  if (counts[first] >= 3) {
    counts[first] -= 3;
    current.push({ type: 'pon', tiles: [first, first, first], concealed: true });
    extractMelds(counts, current, results);
    current.pop();
    counts[first] += 3;
  }
  if (first <= 26 && first % 9 <= 6 && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first]--; counts[first + 1]--; counts[first + 2]--;
    current.push({ type: 'chi', tiles: [first, first + 1, first + 2], concealed: true });
    extractMelds(counts, current, results);
    current.pop();
    counts[first]++; counts[first + 1]++; counts[first + 2]++;
  }
}

function findAllDecompositions(handCounts, meldsCount) {
  const total = handCounts.reduce((a, b) => a + b, 0);
  if (total + meldsCount * 3 !== 17) return [];
  const res = [];
  for (let i = 0; i < 34; i++) {
    if (handCounts[i] >= 2) {
      const next = [...handCounts];
      next[i] -= 2;
      const ms = [];
      extractMelds(next, [], ms);
      for (const m of ms) res.push({ pair: i, melds: m });
    }
  }
  return res;
}

function isLiKuLiKu(handCounts, meldsCount) {
  if (meldsCount > 0) return false;
  if (handCounts.reduce((a, b) => a + b, 0) !== 17) return false;
  let pairs = 0, triplets = 0;
  for (const c of handCounts) {
    if (c === 2) pairs++;
    else if (c === 3) triplets++;
    else if (c === 4) pairs += 2;
    else if (c !== 0) return false;
  }
  return pairs === 7 && triplets === 1;
}

function getWaits(handCounts16, melds = [], rules = DEFAULT_RULES) {
  const waits = [];
  for (let t = 0; t < 34; t++) {
    if (handCounts16[t] >= 4) continue;
    const test = [...handCounts16];
    test[t]++;
    if (findAllDecompositions(test, melds.length).length > 0 || (rules.allowLiKu && isLiKuLiKu(test, melds.length))) {
      waits.push(t);
    }
  }
  return waits;
}

function getSuitType(allTiles) {
  let m = false, p = false, s = false, h = false;
  for (const t of allTiles) {
    if (t <= 8) m = true;
    else if (t <= 17) p = true;
    else if (t <= 26) s = true;
    else h = true;
  }
  const n = (m ? 1 : 0) + (p ? 1 : 0) + (s ? 1 : 0);
  if (n === 0 && h) return 'ziYiSe';
  if (n === 1 && !h) return 'qingYiSe';
  if (n === 1 && h) return 'hunYiSe';
  return 'normal';
}

function calculateScore(ctx, rules = DEFAULT_RULES) {
  const melds = ctx.melds || [];
  const flowers = ctx.flowers || [];
  const flags = ctx.flags || {};
  const decomps = findAllDecompositions(ctx.handCounts, melds.length);
  const liKuOk = rules.allowLiKu && isLiKuLiKu(ctx.handCounts, melds.length);
  if (decomps.length === 0 && !liKuOk) {
    return { isWin: false, totalTai: 0, items: [], totalAmount: 0, waits: [] };
  }

  const waitingCounts = [...ctx.handCounts];
  waitingCounts[ctx.winTile]--;
  const waits = getWaits(waitingCounts, melds, rules);
  const isSingleWait = waits.length === 1;

  const allTiles = [];
  for (let i = 0; i < 34; i++) for (let k = 0; k < ctx.handCounts[i]; k++) allTiles.push(i);
  for (const m of melds) for (let k = 0; k < 3; k++) allTiles.push(m.tiles[0]);
  const suitType = getSuitType(allTiles);
  const isMenQing = melds.every((m) => m.type === 'closed_kong');

  const common = () => {
    const items = [];
    if (ctx.isDealer || (!ctx.isSelfDraw && ctx.isOpponentDealer)) {
      const st = ctx.dealerStreak || 0;
      items.push({ name: st > 0 ? `莊家連${st}拉${st}` : '莊家', tai: st > 0 ? st * 2 + 1 : 1 });
    }
    if (isMenQing && ctx.isSelfDraw) items.push({ name: '門清一摸三', tai: 3 });
    else if (isMenQing) items.push({ name: '門清', tai: 1 });
    else if (ctx.isSelfDraw) items.push({ name: '自摸', tai: 1 });

    if (flags.isAfterKongOrFlower) items.push({ name: '槓上開花', tai: 1 });
    if (flags.isRobbingKong) items.push({ name: '搶槓胡', tai: 1 });
    if (flags.isLastTile) items.push({ name: ctx.isSelfDraw ? '海底撈月' : '海底撈魚', tai: 1 });

    if (rules.hasFlower && flowers.length > 0) {
      const seatIdx = ctx.seatWind - 27 + 1;
      if (flowers.includes(seatIdx)) items.push({ name: `正花(${FLOWER_NAMES[seatIdx]})`, tai: 1 });
      if (flowers.includes(seatIdx + 4)) items.push({ name: `正花(${FLOWER_NAMES[seatIdx + 4]})`, tai: 1 });
      if ([1,2,3,4].every((f) => flowers.includes(f))) items.push({ name: '花槓(春夏秋冬)', tai: rules.flowerKongTai });
      if ([5,6,7,8].every((f) => flowers.includes(f))) items.push({ name: '花槓(梅蘭竹菊)', tai: rules.flowerKongTai });
    }

    if (suitType === 'ziYiSe') items.push({ name: '字一色', tai: rules.ziYiSeTai });
    else if (suitType === 'qingYiSe') items.push({ name: '清一色', tai: 8 });
    else if (suitType === 'hunYiSe') items.push({ name: '湊一色', tai: 4 });
    return items;
  };

  let best = null;
  for (const d of decomps) {
    const items = common();
    const allMelds = [...d.melds, ...melds.map((m) => ({ ...m, concealed: m.type === 'closed_kong' }))];
    const isAllPons = allMelds.every((m) => m.type !== 'chi');
    const isAllExposed = melds.length === 5 && melds.every((m) => m.type !== 'closed_kong');
    if (isAllExposed && !ctx.isSelfDraw) items.push({ name: '全求人', tai: 2 });
    if (isSingleWait && !isAllExposed) items.push({ name: '獨聽', tai: 1 });

    let cp = 0, used = false;
    for (const m of allMelds) {
      if (m.type !== 'chi' && m.concealed) {
        if (!ctx.isSelfDraw && !used && m.type === 'pon' && m.tiles[0] === ctx.winTile && d.pair !== ctx.winTile) {
          used = true;
        } else cp++;
      }
    }
    if (cp >= 5) items.push({ name: '五暗刻', tai: 8 });
    else if (cp === 4) items.push({ name: '四暗刻', tai: 5 });
    else if (cp === 3) items.push({ name: '三暗刻', tai: 2 });

    if (isAllPons) items.push({ name: '碰碰胡', tai: 4 });

    const ponTiles = allMelds.filter((m) => m.type !== 'chi').map((m) => m.tiles[0]);
    const dp = [31,32,33].filter((x) => ponTiles.includes(x)).length;
    const wp = [27,28,29,30].filter((x) => ponTiles.includes(x)).length;

    if (dp === 3) items.push({ name: '大三元', tai: 8 });
    else if (dp === 2 && [31,32,33].includes(d.pair)) items.push({ name: '小三元', tai: 4 });
    else for (const x of [31,32,33]) if (ponTiles.includes(x)) items.push({ name: TILE_NAMES[x], tai: 1 });

    if (wp === 4) items.push({ name: '大四喜', tai: 16 });
    else if (wp === 3 && [27,28,29,30].includes(d.pair)) items.push({ name: '小四喜', tai: 8 });
    else {
      if (ponTiles.includes(ctx.roundWind)) items.push({ name: `圈風${TILE_NAMES[ctx.roundWind]}`, tai: 1 });
      if (ponTiles.includes(ctx.seatWind)) items.push({ name: `門風${TILE_NAMES[ctx.seatWind]}`, tai: 1 });
    }

    const hasHonor = allTiles.some((t) => t >= 27);
    const hasPonOrKong = allMelds.some((m) => m.type !== 'chi');
    if (!ctx.isSelfDraw && !hasPonOrKong && !isSingleWait && (!rules.strictPingHu || (!hasHonor && flowers.length === 0))) {
      items.push({ name: '平胡', tai: 2 });
    }
    const totalTai = items.reduce((s, x) => s + x.tai, 0);
    if (!best || totalTai > best.totalTai) {
      best = { isWin: true, totalTai, items, waits, totalAmount: rules.baseScore + totalTai * rules.taiScore };
    }
  }
  if (liKuOk) {
    const items = [...common(), { name: '嚦咕嚦咕', tai: 8 }];
    const totalTai = items.reduce((s, x) => s + x.tai, 0);
    if (!best || totalTai > best.totalTai) {
      best = { isWin: true, totalTai, items, waits, totalAmount: rules.baseScore + totalTai * rules.taiScore };
    }
  }
  return best;
}

function buildDeck(hasFlower) {
  const deck = [];
  for (let t = 0; t < 34; t++) for (let k = 0; k < 4; k++) deck.push(t);
  if (hasFlower) for (let f = 1; f <= 8; f++) deck.push(100 + f);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// ==========================================
// 多人房間與 WebSocket 狀態機
// ==========================================
const wss = new WebSocketServer({ server });
const rooms = new Map();
const AI_NAMES = ['愛碰阿姨', '鐵齒阿伯', '防守學霸'];

function genRoomCode() {
  let code;
  do { code = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms.has(code));
  return code;
}

function createRoom(hostWs, hostName, rules) {
  const code = genRoomCode();
  const room = {
    code,
    rules: { ...DEFAULT_RULES, ...(rules || {}) },
    phase: 'lobby', // lobby | playing | claiming | ended
    roundWind: 27,
    dealer: 0,
    dealerStreak: 0,
    turn: 0,
    deck: [],
    lastDiscard: null, // { seat, tile }
    lastDrawnTile: null,
    claimTimer: null,
    aiTimer: null,
    pendingClaims: new Map(), // seat -> { action, combo }
    players: [
      { seat: 0, name: hostName || '房主', ws: hostWs, isAI: false, connected: true, score: 0, hand: [], melds: [], flowers: [], discards: [] }
    ],
    lastResult: null,
    log: [`房間 ${code} 已建立`],
  };
  hostWs._roomCode = code;
  hostWs._seat = 0;
  rooms.set(code, room);
  return room;
}

function addLog(room, msg) {
  room.log.unshift(msg);
  if (room.log.length > 10) room.log.pop();
}

function sendTo(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function sanitizeRoomState(room, viewerSeat) {
  const revealAll = room.phase === 'ended';
  const myClaims = room.phase === 'claiming' ? getValidClaimsForSeat(room, viewerSeat) : [];
  return {
    type: 'state',
    code: room.code,
    phase: room.phase,
    rules: room.rules,
    roundWind: room.roundWind,
    dealer: room.dealer,
    dealerStreak: room.dealerStreak,
    turn: room.turn,
    deckRemaining: room.deck.length,
    lastDiscard: room.lastDiscard,
    viewerSeat,
    myClaims,
    selfActions: room.phase === 'playing' && room.turn === viewerSeat ? getSelfActions(room, viewerSeat) : null,
    players: room.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      isAI: p.isAI,
      connected: p.connected,
      score: p.score,
      handCount: p.hand.length,
      hand: p.seat === viewerSeat || revealAll ? [...p.hand].sort((a, b) => a - b) : null,
      melds: p.melds,
      flowers: p.flowers,
      discards: p.discards,
    })),
    lastResult: room.lastResult,
    log: room.log,
  };
}

function broadcastRoom(room) {
  for (const p of room.players) {
    if (p.ws && !p.isAI && p.connected) {
      sendTo(p.ws, sanitizeRoomState(room, p.seat));
    }
  }
}

function fillAI(room) {
  let aiIdx = 0;
  while (room.players.length < 4) {
    const seat = room.players.length;
    const name = AI_NAMES[aiIdx % AI_NAMES.length];
    aiIdx++;
    room.players.push({ seat, name, ws: null, isAI: true, connected: true, score: 0, hand: [], melds: [], flowers: [], discards: [] });
  }
}

function drawTileWithFlower(room, seat, fromBack = false) {
  const p = room.players[seat];
  let hadFlower = false;
  while (room.deck.length > 16) {
    const t = fromBack ? room.deck.pop() : room.deck.shift();
    if (t >= 100) {
      p.flowers.push(t - 100);
      hadFlower = true;
      fromBack = true;
      addLog(room, `${p.name} 補花 ${FLOWER_NAMES[t - 100]}`);
      continue;
    }
    p.hand.push(t);
    return { tile: t, hadFlower };
  }
  return { tile: null, hadFlower };
}

function startRound(room) {
  clearTimeout(room.claimTimer);
  clearTimeout(room.aiTimer);
  if (room.players.length < 4) fillAI(room);

  room.phase = 'playing';
  room.deck = buildDeck(room.rules.hasFlower);
  room.lastDiscard = null;
  room.lastDrawnTile = null;
  room.lastResult = null;
  room.pendingClaims.clear();

  for (const p of room.players) {
    p.hand = []; p.melds = []; p.flowers = []; p.discards = [];
  }

  // 發牌：每家 16 張（自動補花）
  for (let i = 0; i < 16; i++) {
    for (let s = 0; s < 4; s++) {
      drawTileWithFlower(room, s, false);
    }
  }
  // 莊家多摸 1 張
  room.turn = room.dealer;
  const d = drawTileWithFlower(room, room.dealer, false);
  room.lastDrawnTile = d.tile;
  addLog(room, `開局！莊家為 ${room.players[room.dealer].name}（連${room.dealerStreak}拉${room.dealerStreak}）`);
  broadcastRoom(room);
  scheduleAIIfNeeded(room);
}

function getSeatWind(room, seat) {
  return 27 + ((seat - room.dealer + 4) % 4);
}

function getSelfActions(room, seat) {
  const p = room.players[seat];
  const counts = toCounts(p.hand);
  const canWin = room.lastDrawnTile !== null && calculateScore({
    handCounts: counts,
    winTile: room.lastDrawnTile,
    melds: p.melds,
    flowers: p.flowers,
    isSelfDraw: true,
    roundWind: room.roundWind,
    seatWind: getSeatWind(room, seat),
    isDealer: seat === room.dealer,
    dealerStreak: room.dealerStreak,
    flags: { isLastTile: room.deck.length <= 16 }
  }, room.rules).isWin;

  const closedKongs = [];
  for (let t = 0; t < 34; t++) if (counts[t] === 4) closedKongs.push(t);
  return { canWin, closedKongs };
}

function getValidClaimsForSeat(room, seat) {
  if (!room.lastDiscard || room.lastDiscard.seat === seat) return [];
  const p = room.players[seat];
  const tile = room.lastDiscard.tile;
  const counts = toCounts(p.hand);
  const claims = [];

  // 胡
  const test = [...counts];
  test[tile]++;
  const winRes = calculateScore({
    handCounts: test,
    winTile: tile,
    melds: p.melds,
    flowers: p.flowers,
    isSelfDraw: false,
    roundWind: room.roundWind,
    seatWind: getSeatWind(room, seat),
    isDealer: seat === room.dealer,
    dealerStreak: room.dealerStreak,
    isOpponentDealer: room.lastDiscard.seat === room.dealer,
    flags: { isLastTile: room.deck.length <= 16 }
  }, room.rules);
  if (winRes.isWin) claims.push({ action: 'win', label: `胡 (${winRes.totalTai}台)` });

  // 槓 / 碰
  if (counts[tile] >= 3) claims.push({ action: 'kong', label: '明槓' });
  if (counts[tile] >= 2) claims.push({ action: 'pon', label: '碰' });

  // 吃（僅限下家且數牌）
  const nextSeat = (room.lastDiscard.seat + 1) % 4;
  if (seat === nextSeat && tile <= 26) {
    const num = tile % 9;
    const combos = [];
    if (num >= 2 && counts[tile - 2] > 0 && counts[tile - 1] > 0) combos.push([tile - 2, tile - 1, tile]);
    if (num >= 1 && num <= 7 && counts[tile - 1] > 0 && counts[tile + 1] > 0) combos.push([tile - 1, tile, tile + 1]);
    if (num <= 6 && counts[tile + 1] > 0 && counts[tile + 2] > 0) combos.push([tile, tile + 1, tile + 2]);
    if (combos.length > 0) claims.push({ action: 'chi', label: '吃', combos });
  }
  return claims;
}

function chooseAIDiscard(p) {
  const counts = toCounts(p.hand);
  // 簡單啟發式：優先打孤立字牌 -> 邊張孤牌 -> 隨機
  const candidates = p.hand.map((t, idx) => {
    let score = 0;
    if (t >= 27) score -= counts[t] === 1 ? 10 : -5;
    else {
      const n = t % 9;
      if (counts[t] >= 2) score += 8;
      if (n > 0 && counts[t - 1] > 0) score += 4;
      if (n < 8 && counts[t + 1] > 0) score += 4;
      if (n > 1 && counts[t - 2] > 0) score += 2;
      if (n < 7 && counts[t + 2] > 0) score += 2;
    }
    return { t, idx, score };
  });
  candidates.sort((a, b) => a.score - b.score);
  return candidates[0].t;
}

function scheduleAIIfNeeded(room) {
  clearTimeout(room.aiTimer);
  if (room.phase !== 'playing') return;
  const p = room.players[room.turn];
  if (!p.isAI && p.connected) return;

  room.aiTimer = setTimeout(() => {
    if (room.phase !== 'playing' || room.turn !== p.seat) return;
    const sa = getSelfActions(room, p.seat);
    if (sa.canWin) {
      handleSelfWin(room, p.seat);
      return;
    }
    if (sa.closedKongs.length > 0) {
      handleClosedKong(room, p.seat, sa.closedKongs[0]);
      return;
    }
    const tile = chooseAIDiscard(p);
    handleDiscard(room, p.seat, tile);
  }, 850);
}

function handleSelfWin(room, seat) {
  const p = room.players[seat];
  const winTile = room.lastDrawnTile !== null ? room.lastDrawnTile : p.hand[p.hand.length - 1];
  const res = calculateScore({
    handCounts: toCounts(p.hand),
    winTile,
    melds: p.melds,
    flowers: p.flowers,
    isSelfDraw: true,
    roundWind: room.roundWind,
    seatWind: getSeatWind(room, seat),
    isDealer: seat === room.dealer,
    dealerStreak: room.dealerStreak,
    flags: { isLastTile: room.deck.length <= 16 }
  }, room.rules);
  if (!res.isWin) return;

  let totalGain = 0;
  for (const op of room.players) {
    if (op.seat === seat) continue;
    op.score -= res.totalAmount;
    totalGain += res.totalAmount;
  }
  p.score += totalGain;
  const isDealerWin = seat === room.dealer;
  room.lastResult = {
    type: 'selfdraw',
    winnerSeats: [seat],
    loserSeat: null,
    winTile,
    details: [{ seat, name: p.name, totalTai: res.totalTai, totalAmount: res.totalAmount, items: res.items }],
  };
  if (isDealerWin) room.dealerStreak++;
  else {
    room.dealer = (room.dealer + 1) % 4;
    room.dealerStreak = 0;
  }
  room.phase = 'ended';
  addLog(room, `${p.name} 自摸 ${res.totalTai} 台！`);
  broadcastRoom(room);
}

function handleClosedKong(room, seat, tile) {
  const p = room.players[seat];
  const counts = toCounts(p.hand);
  if (counts[tile] < 4) return;
  for (let i = 0; i < 4; i++) {
    const idx = p.hand.indexOf(tile);
    if (idx !== -1) p.hand.splice(idx, 1);
  }
  p.melds.push({ type: 'closed_kong', tiles: [tile, tile, tile, tile] });
  addLog(room, `${p.name} 暗槓 ${TILE_NAMES[tile]}`);
  const d = drawTileWithFlower(room, seat, true);
  room.lastDrawnTile = d.tile;
  if (d.tile === null) {
    handleDrawGame(room);
    return;
  }
  broadcastRoom(room);
  scheduleAIIfNeeded(room);
}

function handleDrawGame(room) {
  room.phase = 'ended';
  room.dealerStreak++;
  room.lastResult = { type: 'draw', message: '流局（臭莊），莊家連莊' };
  addLog(room, '流局（臭莊）！莊家連莊');
  broadcastRoom(room);
}

function handleDiscard(room, seat, tile) {
  if (room.phase !== 'playing' || room.turn !== seat) return;
  const p = room.players[seat];
  const idx = p.hand.indexOf(tile);
  if (idx === -1) return;
  p.hand.splice(idx, 1);
  p.discards.push(tile);
  room.lastDiscard = { seat, tile };
  room.lastDrawnTile = null;
  addLog(room, `${p.name} 打出 ${TILE_NAMES[tile]}`);

  // 檢查其他三家可否回應
  const claimants = [];
  for (let s = 0; s < 4; s++) {
    if (s === seat) continue;
    const cs = getValidClaimsForSeat(room, s);
    if (cs.length > 0) claimants.push({ seat: s, claims: cs });
  }

  if (claimants.length === 0) {
    advanceNextTurn(room, (seat + 1) % 4);
    return;
  }

  room.phase = 'claiming';
  room.pendingClaims.clear();
  // AI 立即決定
  for (const c of claimants) {
    const pl = room.players[c.seat];
    if (pl.isAI || !pl.connected) {
      if (c.claims.some((x) => x.action === 'win')) room.pendingClaims.set(c.seat, { action: 'win' });
      else if (c.claims.some((x) => x.action === 'pon') && Math.random() < 0.55) room.pendingClaims.set(c.seat, { action: 'pon' });
      else room.pendingClaims.set(c.seat, { action: 'pass' });
    }
  }
  broadcastRoom(room);

  // 若全部都已回應，直接結算
  if (claimants.every((c) => room.pendingClaims.has(c.seat))) {
    resolveClaims(room);
    return;
  }
  clearTimeout(room.claimTimer);
  room.claimTimer = setTimeout(() => resolveClaims(room), 5000);
}

function advanceNextTurn(room, nextSeat) {
  if (room.deck.length <= 16) {
    handleDrawGame(room);
    return;
  }
  room.phase = 'playing';
  room.turn = nextSeat;
  const d = drawTileWithFlower(room, nextSeat, false);
  room.lastDrawnTile = d.tile;
  if (d.tile === null) {
    handleDrawGame(room);
    return;
  }
  broadcastRoom(room);
  scheduleAIIfNeeded(room);
}

function resolveClaims(room) {
  clearTimeout(room.claimTimer);
  if (room.phase !== 'claiming' || !room.lastDiscard) return;

  const { seat: discardSeat, tile } = room.lastDiscard;
  const winSeats = [];
  let kongSeat = null, ponSeat = null, chiClaim = null;

  for (const [s, c] of room.pendingClaims.entries()) {
    if (c.action === 'win') winSeats.push(s);
    else if (c.action === 'kong' && kongSeat === null) kongSeat = s;
    else if (c.action === 'pon' && ponSeat === null) ponSeat = s;
    else if (c.action === 'chi' && chiClaim === null) chiClaim = { seat: s, combo: c.combo };
  }

  // 胡牌優先（支援一炮多響）
  if (winSeats.length > 0) {
    const winners = room.rules.allowMultiRon ? winSeats : [winSeats[0]];
    const details = [];
    let loserPay = 0;
    for (const ws of winners) {
      const p = room.players[ws];
      const counts = toCounts([...p.hand, tile]);
      const res = calculateScore({
        handCounts: counts,
        winTile: tile,
        melds: p.melds,
        flowers: p.flowers,
        isSelfDraw: false,
        roundWind: room.roundWind,
        seatWind: getSeatWind(room, ws),
        isDealer: ws === room.dealer,
        dealerStreak: room.dealerStreak,
        isOpponentDealer: discardSeat === room.dealer,
        flags: { isLastTile: room.deck.length <= 16 }
      }, room.rules);
      p.hand.push(tile);
      p.score += res.totalAmount;
      loserPay += res.totalAmount;
      details.push({ seat: ws, name: p.name, totalTai: res.totalTai, totalAmount: res.totalAmount, items: res.items });
    }
    room.players[discardSeat].score -= loserPay;
    const dealerWon = winners.includes(room.dealer);
    room.lastResult = { type: 'ron', winnerSeats: winners, loserSeat: discardSeat, winTile: tile, details };
    if (dealerWon) room.dealerStreak++;
    else { room.dealer = (room.dealer + 1) % 4; room.dealerStreak = 0; }
    room.phase = 'ended';
    addLog(room, `${details.map((d) => `${d.name}(${d.totalTai}台)`).join('、')} 胡 ${room.players[discardSeat].name}！`);
    broadcastRoom(room);
    return;
  }

  if (kongSeat !== null) {
    const p = room.players[kongSeat];
    for (let i = 0; i < 3; i++) p.hand.splice(p.hand.indexOf(tile), 1);
    p.melds.push({ type: 'open_kong', tiles: [tile, tile, tile, tile] });
    room.players[discardSeat].discards.pop();
    addLog(room, `${p.name} 槓 ${TILE_NAMES[tile]}`);
    room.phase = 'playing';
    room.turn = kongSeat;
    const d = drawTileWithFlower(room, kongSeat, true);
    room.lastDrawnTile = d.tile;
    if (d.tile === null) { handleDrawGame(room); return; }
    broadcastRoom(room);
    scheduleAIIfNeeded(room);
    return;
  }

  if (ponSeat !== null) {
    const p = room.players[ponSeat];
    for (let i = 0; i < 2; i++) p.hand.splice(p.hand.indexOf(tile), 1);
    p.melds.push({ type: 'pon', tiles: [tile, tile, tile] });
    room.players[discardSeat].discards.pop();
    addLog(room, `${p.name} 碰 ${TILE_NAMES[tile]}`);
    room.phase = 'playing';
    room.turn = ponSeat;
    room.lastDrawnTile = null;
    broadcastRoom(room);
    scheduleAIIfNeeded(room);
    return;
  }

  if (chiClaim !== null && chiClaim.combo) {
    const p = room.players[chiClaim.seat];
    for (const ct of chiClaim.combo) {
      if (ct === tile) continue;
      const idx = p.hand.indexOf(ct);
      if (idx !== -1) p.hand.splice(idx, 1);
    }
    p.melds.push({ type: 'chi', tiles: chiClaim.combo });
    room.players[discardSeat].discards.pop();
    addLog(room, `${p.name} 吃 ${TILE_NAMES[tile]}`);
    room.phase = 'playing';
    room.turn = chiClaim.seat;
    room.lastDrawnTile = null;
    broadcastRoom(room);
    scheduleAIIfNeeded(room);
    return;
  }

  advanceNextTurn(room, (discardSeat + 1) % 4);
}

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === 'create') {
      const room = createRoom(ws, (msg.name || '玩家1').slice(0, 10), msg.rules);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'join') {
      const code = String(msg.code || '').trim();
      const room = rooms.get(code);
      if (!room) { sendTo(ws, { type: 'error', message: `找不到房號 ${code}` }); return; }
      if (room.phase !== 'lobby') { sendTo(ws, { type: 'error', message: '此房間已開局' }); return; }
      if (room.players.length >= 4) { sendTo(ws, { type: 'error', message: '房間已滿' }); return; }
      const seat = room.players.length;
      ws._roomCode = code;
      ws._seat = seat;
      room.players.push({ seat, name: (msg.name || `玩家${seat + 1}`).slice(0, 10), ws, isAI: false, connected: true, score: 0, hand: [], melds: [], flowers: [], discards: [] });
      addLog(room, `${room.players[seat].name} 加入房間`);
      broadcastRoom(room);
      return;
    }

    const room = rooms.get(ws._roomCode);
    if (!room) return;
    const seat = ws._seat;

    if (msg.type === 'fillAI' && room.phase === 'lobby') {
      fillAI(room);
      addLog(room, '已補滿 AI 電腦玩家');
      broadcastRoom(room);
    } else if (msg.type === 'start' && (room.phase === 'lobby' || room.phase === 'ended')) {
      startRound(room);
    } else if (msg.type === 'discard') {
      handleDiscard(room, seat, msg.tile);
    } else if (msg.type === 'selfWin' && room.phase === 'playing' && room.turn === seat) {
      handleSelfWin(room, seat);
    } else if (msg.type === 'closedKong' && room.phase === 'playing' && room.turn === seat) {
      handleClosedKong(room, seat, msg.tile);
    } else if (msg.type === 'claim' && room.phase === 'claiming') {
      room.pendingClaims.set(seat, { action: msg.action, combo: msg.combo });
      const activeSeats = [];
      for (let s = 0; s < 4; s++) {
        if (s !== room.lastDiscard.seat && getValidClaimsForSeat(room, s).length > 0) activeSeats.push(s);
      }
      if (activeSeats.every((s) => room.pendingClaims.has(s))) resolveClaims(room);
    }
  });

  ws.on('close', () => {
    const room = rooms.get(ws._roomCode);
    if (!room) return;
    const p = room.players[ws._seat];
    if (p) {
      p.connected = false;
      p.ws = null;
      addLog(room, `${p.name} 已斷線，由 AI 自動託管`);
      broadcastRoom(room);
      if (room.phase === 'playing' && room.turn === p.seat) scheduleAIIfNeeded(room);
    }
  });
});

server.listen(PORT, () => {
  console.log(`台灣 16 張麻將伺服器已啟動：http://localhost:${PORT}`);
});
