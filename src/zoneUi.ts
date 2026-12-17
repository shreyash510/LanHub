/**
 * The Zone screen of the panel: rooms list, board, and the room's own chat.
 * These parts are put into the page made by chatView.ts and use its helpers
 * ($, el, state, vscode). Text from others is only ever set as plain text.
 */

// Looks like the rest of VS Code: every shade is made from the theme's own text
// and background colors, so it fits any theme and has no colors of its own.
export const ZONE_CSS = /* css */ `
  #zone { --ink: var(--vscode-foreground); --paper: var(--vscode-sideBar-background);
          --line: var(--vscode-widget-border, color-mix(in srgb, var(--ink) 20%, transparent));
          --sqLight: color-mix(in srgb, var(--ink) 46%, var(--paper)); --sqDark: color-mix(in srgb, var(--ink) 30%, var(--paper));
          --white: color-mix(in srgb, var(--ink) 80%, #fff); --black: var(--paper);
          overflow-y: auto; scrollbar-width: none; }
  .vscode-light #zone, .vscode-high-contrast-light #zone {
          --sqLight: color-mix(in srgb, var(--ink) 18%, var(--paper)); --sqDark: color-mix(in srgb, var(--ink) 36%, var(--paper));
          --white: var(--paper); --black: var(--ink); }
  #zone button.main { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 45%, transparent); }
  #zoneBtn { position: relative; }
  #zoneDot { position: absolute; top: -3px; right: -3px; width: 8px; height: 8px; border-radius: 50%; background: var(--vscode-foreground); }
  .znote { margin: 8px 10px 0; padding: 6px 9px; border-radius: 3px; font-size: 12px; background: var(--vscode-editorWidget-background);
           border: 1px solid var(--line); }
  .znew { display: flex; gap: 6px; padding: 10px 12px 6px; }
  .znew button { flex: 1; }
  .znew select { font: inherit; padding: 4px; border-radius: 3px; color: var(--vscode-dropdown-foreground);
                 background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); }
  .znew select { flex: none; }
  #zMine { margin: 10px 12px 2px; padding: 8px 10px; border-radius: 4px; display: flex; align-items: center; gap: 10px;
           border: 1px solid var(--line); background: var(--vscode-editorWidget-background); }
  #zMine .mid { flex: 1; min-width: 0; }
  #zMine .title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #zMine .sub { font-size: 12px; opacity: .8; }
  .zgame { display: flex; align-items: center; gap: 10px; padding: 7px 12px; cursor: pointer; }
  .zgame:hover { background: var(--vscode-list-hoverBackground); }
  .zgame.on { background: var(--vscode-list-inactiveSelectionBackground); }
  .zgame .gi { flex: none; width: 34px; height: 34px; border-radius: 6px; display: flex; align-items: center; justify-content: center;
               font-size: 22px; border: 1px solid var(--line); font-family: 'Segoe UI Symbol', 'Apple Symbols', 'DejaVu Sans', sans-serif; }
  .zgame .mid { flex: 1; min-width: 0; }
  .zgame .title { font-weight: 600; }
  .zgame .sub { font-size: 12px; opacity: .75; }
  .zgi { font-family: 'Segoe UI Symbol', 'Apple Symbols', 'DejaVu Sans', sans-serif; margin-right: 4px; }
  .zrow { display: flex; align-items: center; gap: 10px; padding: 7px 12px; }
  .zrow .mid { flex: 1; min-width: 0; }
  .zrow .title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .zrow .sub { font-size: 12px; opacity: .75; }
  #zRoom { flex: 1; display: flex; flex-direction: column; min-height: 0; padding: 6px 10px 0; }
  .zseat { display: flex; align-items: center; gap: 6px; padding: 4px 1px; min-height: 18px; flex: none; }
  .zseat .nm { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .zseat .tag { font-size: 11px; opacity: .7; flex: none; }
  .zseat .turn { margin-left: auto; font-size: 11px; font-weight: 600; flex: none; }
  .zpip { flex: none; width: 10px; height: 10px; border-radius: 50%; box-sizing: border-box;
          border: 1px solid color-mix(in srgb, var(--ink) 60%, var(--paper)); }
  .zpip.w { background: var(--white); } .zpip.b { background: var(--black); }
  #zBoard { flex: none; align-self: center; width: min(100%, max(200px, calc(100vh - 290px))); aspect-ratio: 1;
            display: grid; grid-template-columns: repeat(8, 1fr); grid-template-rows: repeat(8, 1fr);
            border-radius: 3px; overflow: hidden; container-type: inline-size; user-select: none; }
  #zBoard button, #zBoard button:hover { position: relative; padding: 0; margin: 0; border-radius: 0; min-width: 0; min-height: 0; overflow: hidden;
            background: var(--sqLight); cursor: default; display: flex; align-items: center; justify-content: center; }
  #zBoard button.dark, #zBoard button.dark:hover { background: var(--sqDark); }
  #zBoard button.can { cursor: pointer; }
  #zBoard button.last { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 70%, transparent); }
  #zBoard button.check { box-shadow: inset 0 0 0 2px var(--paper), inset 0 0 0 4px var(--ink); }
  #zBoard button.sel { box-shadow: inset 0 0 0 2px var(--ink), inset 0 0 0 100px color-mix(in srgb, var(--ink) 22%, transparent); }
  #zBoard button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  #zBoard button.to::after { content: ''; position: absolute; width: 26%; height: 26%; border-radius: 50%; background: var(--ink); opacity: .75; }
  #zBoard button.to.full::after { width: 92%; height: 92%; background: none; border: 2px solid var(--ink); box-sizing: border-box; }
  .zp { font-family: 'Segoe UI Symbol', 'Apple Symbols', 'DejaVu Sans', sans-serif; font-size: 10cqw; line-height: 1; pointer-events: none; }
  .zp.w { color: var(--white); text-shadow: 0 0 1px var(--black), 0 0 1px var(--black), 0 0 2px var(--black); }
  .zp.b { color: var(--black); text-shadow: 0 0 1px color-mix(in srgb, var(--white) 55%, transparent); }
  #zTBoard { flex: none; align-self: center; width: min(100%, max(180px, calc(100vh - 330px)), 300px); aspect-ratio: 1;
             display: grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(3, 1fr); gap: 3px;
             background: color-mix(in srgb, var(--ink) 45%, var(--paper)); border-radius: 4px; overflow: hidden;
             container-type: inline-size; user-select: none; margin: 4px 0; }
  #zTBoard button, #zTBoard button:hover { padding: 0; margin: 0; border-radius: 0; min-width: 0; min-height: 0;
             background: var(--paper); color: var(--ink); cursor: default; display: flex; align-items: center; justify-content: center;
             font-size: 22cqw; font-weight: 300; line-height: 1; font-family: var(--vscode-font-family); }
  #zTBoard button.can { cursor: pointer; }
  #zTBoard button.can:hover { background: color-mix(in srgb, var(--ink) 10%, var(--paper)); }
  #zTBoard button.can:hover::after { content: attr(data-mine); opacity: .3; }
  #zTBoard button.last { background: color-mix(in srgb, var(--ink) 8%, var(--paper)); }
  #zTBoard button.win { background: color-mix(in srgb, var(--ink) 24%, var(--paper)); font-weight: 600; }
  #zTBoard button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  /* Ludo: the four colours are muted and mixed with the theme */
  #zone { --lr: color-mix(in srgb, #d0453f 70%, var(--paper)); --lg: color-mix(in srgb, #3f9e5c 70%, var(--paper));
          --ly: color-mix(in srgb, #d6a91c 72%, var(--paper)); --lb: color-mix(in srgb, #3f74c4 70%, var(--paper)); }
  #zLBoard { flex: none; align-self: center; width: min(100%, max(240px, calc(100vh - 300px))); aspect-ratio: 1;
             display: grid; grid-template-columns: repeat(15, minmax(0, 1fr)); grid-template-rows: repeat(15, minmax(0, 1fr)); box-sizing: border-box; max-width: 100%;
             border: 1px solid var(--line); border-radius: 4px; overflow: hidden; container-type: inline-size; user-select: none; margin: 4px 0; }
  #zLBoard div { position: relative; display: flex; align-items: center; justify-content: center; min-width: 0; min-height: 0; }
  #zLBoard .tr { background: var(--paper); box-shadow: inset 0 0 0 .5px var(--line); }
  #zLBoard .c0 { background: var(--lr); } #zLBoard .c1 { background: var(--lg); }
  #zLBoard .c2 { background: var(--ly); } #zLBoard .c3 { background: var(--lb); }
  #zLBoard .yard { opacity: .9; }
  #zLBoard .spot { background: var(--paper); border-radius: 50%; margin: 8%; box-shadow: inset 0 0 0 1px var(--line); }
  #zLBoard .star::before { content: '\\2605'; position: absolute; font-size: 4.2cqw; opacity: .45; color: var(--ink); }
  #zLBoard .mid { background: color-mix(in srgb, var(--ink) 12%, var(--paper)); }
  #zLBoard .can { cursor: pointer; }
  .lp { width: 70%; height: 70%; border-radius: 50%; box-sizing: border-box; border: 1.5px solid color-mix(in srgb, var(--ink) 75%, var(--paper));
        box-shadow: 0 1px 2px rgba(0,0,0,.4); display: flex; align-items: center; justify-content: center;
        font-size: 3cqw; font-weight: 700; color: var(--paper); z-index: 1; }
  .lp.p0 { background: #d0453f; } .lp.p1 { background: #3f9e5c; } .lp.p2 { background: #d6a91c; } .lp.p3 { background: #3f74c4; }
  .lp.go { outline: 2px solid var(--ink); outline-offset: 1px; animation: lpPulse 1s ease-in-out infinite; }
  @keyframes lpPulse { 50% { transform: scale(1.15); } }
  #zLPlayers { flex: none; display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 4px 1px; font-size: 12px; }
  #zLPlayers span.pl { display: inline-flex; align-items: center; gap: 5px; }
  #zLPlayers .dot { width: 10px; height: 10px; border-radius: 50%; }
  #zLPlayers .now { font-weight: 700; text-decoration: underline; }
  /* Plain games (no colours): only the theme's own shades; shapes and patterns tell the players apart */
  body.plain #zone { --lr: color-mix(in srgb, var(--ink) 8%, var(--paper)); --lg: color-mix(in srgb, var(--ink) 20%, var(--paper));
                     --ly: color-mix(in srgb, var(--ink) 32%, var(--paper)); --lb: color-mix(in srgb, var(--ink) 44%, var(--paper)); }
  body.plain .lp.p0, body.plain .lp.p1, body.plain .lp.p2, body.plain .lp.p3 {
          background: var(--paper); color: var(--ink); border: 1.5px solid var(--ink); box-shadow: none;
          font-size: 4cqw; font-weight: 400; line-height: 1; }
  body.plain .lp.p0::before { content: '●'; } body.plain .lp.p1::before { content: '▲'; }
  body.plain .lp.p2::before { content: '■'; } body.plain .lp.p3::before { content: '◆'; }
  body.plain #zLBoard .spot::after { position: absolute; font-size: 4cqw; color: var(--ink); opacity: .3; }
  body.plain #zLBoard .spot.s0::after { content: '●'; } body.plain #zLBoard .spot.s1::after { content: '▲'; }
  body.plain #zLBoard .spot.s2::after { content: '■'; } body.plain #zLBoard .spot.s3::after { content: '◆'; }
  .zmk { font-family: 'Segoe UI Symbol', 'Apple Symbols', 'DejaVu Sans', sans-serif; font-size: 11px; width: 12px; text-align: center; }
  #zSBoard { flex: none; align-self: center; display: block; width: min(100%, max(220px, calc(100vh - 320px))); aspect-ratio: 1;
              border: 1px solid var(--line); border-radius: 4px; margin: 4px 0; background: color-mix(in srgb, var(--ink) 6%, var(--paper)); }
  #zSPad { flex: none; display: grid; grid-template-columns: repeat(3, 34px); grid-template-rows: repeat(2, 26px); gap: 3px;
           justify-content: center; padding: 2px 0 4px; }
  #zSPad button { padding: 0; font-size: 13px; }
  #zKBoard { flex: none; align-self: center; display: block; width: 100%; aspect-ratio: 3 / 1;
             border: 1px solid var(--line); border-radius: 4px; margin: 4px 0; background: color-mix(in srgb, var(--ink) 4%, var(--paper)); }
  #zKCtl { flex: none; display: grid; grid-template-columns: auto 1fr 34px; gap: 4px 8px; align-items: center; padding: 2px 0 4px; font-size: 12px; }
  #zKCtl input[type=range] { width: 100%; }
  #zKCtl .row { grid-column: 1 / -1; display: flex; gap: 6px; justify-content: center; }
  #zKCtl .row button { min-width: 44px; }
  #zSCount { font-size: 18px; font-weight: 700; margin-left: 6px; }
  #zLTimer { margin-left: 6px; opacity: .75; font-variant-numeric: tabular-nums; }
  #zLTimer.low { opacity: 1; font-weight: 700; }
  .zplace { font-size: 11px; font-weight: 700; padding: 0 5px; border-radius: 8px; border: 1px solid var(--line); }
  .zdie { font-size: 22px; line-height: 1; vertical-align: middle; margin-right: 4px; }
  .zmark { flex: none; width: 14px; text-align: center; font-weight: 700; font-size: 12px; }
  #zPromo { display: flex; align-items: center; gap: 6px; padding: 6px 0 0; font-size: 12px; }
  #zPromo button { padding: 2px 9px; font-size: 17px; line-height: 1.2; }
  #zMoves { flex: none; font-size: 11px; opacity: .7; white-space: nowrap; overflow: hidden; direction: rtl; text-align: left; padding: 2px 0; }
  #zInfo { flex: none; font-size: 12px; padding: 2px 0 4px; }
  #zInfo:empty { display: none; }
  #zActs { flex: none; display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 6px; }
  #zActs button { padding: 3px 9px; font-size: 12px; }
  #zLines { flex: 1; min-height: 64px; overflow-y: auto; scrollbar-width: none; padding: 6px 0; font-size: 12.5px; line-height: 1.45;
            border-top: 1px solid var(--line); }
  .zl { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
  .zl.sys { opacity: .65; font-size: 11.5px; }
  #zSay { flex: none; display: flex; gap: 6px; padding: 4px 0 10px; }
  #zSay button { padding: 4px 11px; }
`;

export const ZONE_HTML = /* html */ `
  <section id="zone" class="hidden">
    <div class="chead">
      <button id="zBack" class="icon" title="Back to chats">←</button>
      <div class="mid"><div id="zTitle" class="title">Zone</div><div id="zSub" class="sub"></div></div>
      <button id="zLeave" class="secondary small hidden">Leave</button>
    </div>
    <div id="zNote" class="znote hidden"></div>
    <div id="zLobby">
      <div id="zMine" class="hidden"></div>
      <div class="sect">Games</div>
      <div id="zGames"></div>
      <div class="sect">Create a room</div>
      <div class="znew">
        <select id="zGame" title="Game" aria-label="Game"></select>
        <select id="zSide" title="Your pieces" aria-label="Your pieces">
          <option value="random">Any color</option><option value="w">White</option><option value="b">Black</option>
        </select>
        <select id="zPlayers" class="hidden" title="How many players" aria-label="How many players">
          <option value="2">2 players</option><option value="3">3 players</option><option value="4" selected>4 players</option>
        </select>
        <button id="zCreate" class="secondary main">Create room</button>
        <button id="zBot" class="secondary" title="Nobody to play with? The bot plays the other side (Ludo, Snake: as many bots as players chosen)">🤖 Play the bot</button>
      </div>
      <div class="sect" id="zRoomsTitle">Rooms</div>
      <div id="zRows"></div>
    </div>
    <div id="zRoom" class="hidden">
      <div id="zTop" class="zseat"></div>
      <div id="zBoard"></div>
      <div id="zTBoard" class="hidden"></div>
      <div id="zLPlayers" class="hidden"></div>
      <div id="zLBoard" class="hidden"></div>
      <canvas id="zSBoard" class="hidden" width="480" height="480" aria-label="Snake board"></canvas>
      <div id="zSPad" class="hidden">
        <span></span><button class="secondary" data-d="u" title="Up (↑ or W)">▲</button><span></span>
        <button class="secondary" data-d="l" title="Left (← or A)">◀</button><button class="secondary" data-d="d" title="Down (↓ or S)">▼</button><button class="secondary" data-d="r" title="Right (→ or D)">▶</button>
      </div>
      <canvas id="zKBoard" class="hidden" width="600" height="200" aria-label="Tank Battle field"></canvas>
      <div id="zKCtl" class="hidden">
        <label for="zKAngle">Angle</label><input id="zKAngle" type="range" min="0" max="180" value="45"><span id="zKAngleV">45°</span>
        <label for="zKPower">Power</label><input id="zKPower" type="range" min="1" max="100" value="60"><span id="zKPowerV">60</span>
        <div class="row">
          <button id="zKLeft" class="secondary" title="Drive left (←)">◀</button>
          <button id="zKFire" class="secondary main" title="Fire (Space)">💥 Fire</button>
          <button id="zKRight" class="secondary" title="Drive right (→)">▶</button>
        </div>
      </div>
      <div id="zPromo" class="hidden"></div>
      <div id="zBottom" class="zseat"></div>
      <div id="zMoves"></div>
      <div id="zInfo" role="status"></div>
      <div id="zActs"></div>
      <div id="zLines"></div>
      <div id="zSay">
        <input id="zText" maxlength="500" placeholder="Message to this room">
        <button id="zSend" class="secondary">Send</button>
      </div>
    </div>
  </section>
`;

export const ZONE_JS = String.raw`
  // ── Zone ──
  const PIECE = { k: '\u265A', q: '\u265B', r: '\u265C', b: '\u265D', n: '\u265E', p: '\u265F' };
  const PIECE_NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
  let zSel = -1;          // the square I picked
  let zPromo = null;      // { from, to } while choosing what a pawn becomes
  let zAsk = '';          // 'leave' or 'resign' after the first click
  let zAskTimer;
  let zSeen = '';         // room + number of moves on screen
  let zLastLine = '';
  let zStick = true;      // keep the room chat at the newest message
  // Plain games (no colours): shapes for Ludo, patterns for Snake.
  const PLAIN_LUDO = ['● Circle', '▲ Triangle', '■ Square', '◆ Diamond'];
  const PLAIN_SNAKE = ['█ Solid', '▢ Hollow', '• Dotted', '▒ Light'];
  /** Games in the Zone. Only chess for now; more can be added here. */
  const GAMES = [
    { id: 'chess', name: 'Chess', icon: '\u265E', about: '2 players · others can watch',
      sides: [['random', 'Any color'], ['w', 'White'], ['b', 'Black']] },
    { id: 'ttt', name: 'Tic-tac-toe', icon: '#', about: '2 players · three in a row wins',
      sides: [['random', 'X or O'], ['w', 'X (goes first)'], ['b', 'O']] },
    { id: 'ludo', name: 'Ludo', icon: '\u2684', about: '2 to 4 players · roll the dice and race home',
      sides: [['random', 'Any color'], ['0', 'Red'], ['1', 'Green'], ['2', 'Yellow'], ['3', 'Blue']] },
    { id: 'snake', name: 'Snake', icon: '\u{1F40D}', about: '2 to 4 players · all at once · last snake wins',
      sides: [['random', 'Any color'], ['0', 'Red'], ['1', 'Green'], ['2', 'Yellow'], ['3', 'Blue']] },
    { id: 'tanks', name: 'Tank Battle', icon: '💥', about: '2 to 4 players · drive, aim, fire · last tank wins',
      sides: [['random', 'Any tank'], ['0', 'Red tank'], ['1', 'Green tank'], ['2', 'Yellow tank'], ['3', 'Blue tank']] },
  ];
  /** The color / mark choices of the picked game. */
  function zSides() {
    const g = GAMES.find((x) => x.id === $('zGame').value) || GAMES[0];
    const sel = $('zSide'), was = sel.value;
    sel.textContent = '';
    // Plain games: shapes (Ludo) and patterns (Snake) instead of colour names.
    const plainNames = g.id === 'ludo' ? PLAIN_LUDO : g.id === 'snake' ? PLAIN_SNAKE : null;
    for (const [v, label] of g.sides) {
      const name = state && state.plain && plainNames ? (v === 'random' ? 'Any' : plainNames[Number(v)]) : label;
      const o = el('option', '', name); o.value = v; sel.appendChild(o);
    }
    if ([...sel.options].some((o) => o.value === was)) sel.value = was;
    sel.title = g.id === 'ttt' ? 'Your mark' : 'Your pieces';
    $('zPlayers').classList.toggle('hidden', g.id !== 'ludo' && g.id !== 'snake' && g.id !== 'tanks');
  }
  let zGameFilter = 'chess'; // rooms list shows this game
  /** The board shows only after "Open", "Join", "Watch" or "Create room"; the Zone always opens on the lobby. */
  let zShowRoom = false;
  for (const g of GAMES) {
    const o = el('option', '', g.name); o.value = g.id; $('zGame').appendChild(o);
  }
  zSides();

  // Tic-tac-toe: 9 squares, made once.
  const zTCells = [];
  for (let i = 0; i < 9; i++) {
    const b = el('button');
    b.onclick = () => {
      const r = state.zone.room;
      if (!r || !b.classList.contains('can')) return;
      zAct({ a: 'move', from: i, to: i, n: r.moves.length });
    };
    zTCells.push(b); $('zTBoard').appendChild(b);
  }
  const zAct = (act) => vscode.postMessage({ type: 'zoneAct', act });
  /** From the Zone list in the sidebar: which game to show, or my board. */
  let zNav = null;
  let zWantBoard = false;
  function zApplyNav() {
    if (!zNav) return;
    const nav = zNav; zNav = null;
    if (nav.game && GAMES.some((g) => g.id === nav.game)) { zGameFilter = nav.game; $('zGame').value = nav.game; zSides(); }
    zShowRoom = !!nav.board;
    zWantBoard = !!nav.board; // if the room is still on its way, open it when it comes
    renderZone();
  }
  const zColor = (r) => (r.ludo || r.snake || r.tank) ? (zLudoSeat(r) >= 0 ? 'p' : null)
    : (r.w && r.w.id === state.me.id ? 'w' : r.b && r.b.id === state.me.id ? 'b' : null);
  /** Am I playing a game that is going on right now? */
  const zPlaying = (r) => !!r && r.state === 'playing' && !!zColor(r);
  /** My seat in a Ludo room (0 Red … 3 Blue), or -1. */
  const zLudoSeat = (r) => { const g = r.ludo || r.snake || r.tank; return g ? g.seats.findIndex((x) => x && x.id === state.me.id) : -1; };
  const zSquareName = (i) => 'abcdefgh'[i % 8] + (8 - (i >> 3));

  // The 64 squares are made once, so dragging a piece is never interrupted.
  const zCells = [];
  for (let n = 0; n < 64; n++) {
    const b = el('button');
    b.onclick = () => zClick(zAt(n));
    b.ondragstart = (e) => {
      const sq = zAt(n);
      if (!zFrom(sq).length) { e.preventDefault(); return; }
      zSel = sq; zPromo = null;
      e.dataTransfer.setData('text/plain', '');
      e.dataTransfer.effectAllowed = 'move';
      setTimeout(renderZone, 0);
    };
    b.ondragover = (e) => { if (zSel >= 0) e.preventDefault(); };
    b.ondrop = (e) => { e.preventDefault(); zTry(zAt(n)); };
    zCells.push(b); $('zBoard').appendChild(b);
  }
  /** Black sees the board from the other side. */
  function zAt(n) { const r = state.zone.room; return r && zColor(r) === 'b' ? 63 - n : n; }
  function zFrom(sq) {
    const z = state.zone, r = z.room;
    if (!r || !z.online || r.state !== 'playing' || zColor(r) !== r.turn) return [];
    return r.legal.filter((m) => m.from === sq);
  }
  function zTry(to) {
    const ms = zFrom(zSel).filter((m) => m.to === to);
    if (!ms.length) return false;
    if (ms.length > 1) { zPromo = { from: zSel, to }; renderZone(); return true; }
    zMove(ms[0]);
    return true;
  }
  function zMove(m) {
    zAct({ a: 'move', from: m.from, to: m.to, promo: m.promo, n: state.zone.room.moves.length });
    zSel = -1; zPromo = null; renderZone();
  }
  function zClick(sq) {
    if (zSel >= 0 && zTry(sq)) return;
    zPromo = null;
    zSel = sq !== zSel && zFrom(sq).length ? sq : -1;
    renderZone();
  }
  /** Leave and Give up need a second click. */
  function zSure(what, act) {
    clearTimeout(zAskTimer);
    if (zAsk === what) { zAsk = ''; zAct(act); return; }
    zAsk = what;
    zAskTimer = setTimeout(() => { zAsk = ''; if (screen === 'zone') renderZone(); }, 4000);
    renderZone();
  }

  let zPlainWas = false;
  function renderZone() {
    const z = state.zone, r = z.room;
    // Plain games (no colours), switched with the button in the panel's title bar.
    document.body.classList.toggle('plain', !!state.plain);
    if (!!state.plain !== zPlainWas) { zPlainWas = !!state.plain; zSides(); }
    $('zNote').textContent = r && !z.online ? 'Connection lost. Waiting for the person who created this room…' : z.note || '';
    $('zNote').classList.toggle('hidden', !$('zNote').textContent);
    if (!r) zShowRoom = false;
    else if (zWantBoard) { zShowRoom = true; zWantBoard = false; }
    const onBoard = !!r && zShowRoom;
    $('zLobby').classList.toggle('hidden', onBoard);
    $('zRoom').classList.toggle('hidden', !onBoard);
    $('zLeave').classList.toggle('hidden', !onBoard);
    $('zBack').title = onBoard ? 'Back to games and rooms' : 'Back to chats';
    if (!onBoard) {
      if (!r) { zSeen = ''; zLastLine = ''; zSel = -1; zPromo = null; zAsk = ''; }
      $('zTitle').textContent = 'Zone'; $('zSub').textContent = 'Games and rooms';
      // Only a game you are playing right now stops you; an old or waiting room is left by itself.
      const busy = zPlaying(r);
      $('zCreate').disabled = !!state.error || busy;
      $('zCreate').title = busy ? 'Finish or leave your game first' : r ? 'Leaves your current room and creates a new one' : 'Create a room for the game you picked';
      renderMine(r);
      renderGames(z.rooms);
      renderRooms(z.rooms);
      return;
    }

    const me = zColor(r);
    const seen = r.id + ':' + r.moves.length + ':' + r.state;
    if (seen !== zSeen) { zSeen = seen; zSel = -1; zPromo = null; zAsk = ''; }
    $('zTitle').textContent = r.name;
    $('zSub').textContent = (me ? '' : 'You are watching') +
      (r.watchers.length ? (me ? '' : ' · ') + 'Watching: ' + r.watchers.join(', ') : '');
    $('zLeave').textContent = zAsk === 'leave' ? 'Sure? Leave' : 'Leave';

    const ludo = !!r.ludo, snake = !!r.snake, tank = !!r.tank;
    $('zLBoard').classList.toggle('hidden', !ludo);
    $('zSBoard').classList.toggle('hidden', !snake);
    $('zSPad').classList.toggle('hidden', !snake);
    $('zKBoard').classList.toggle('hidden', !tank);
    $('zKCtl').classList.toggle('hidden', !tank);
    $('zLPlayers').classList.toggle('hidden', !ludo && !snake && !tank);
    $('zTop').classList.toggle('hidden', ludo || snake || tank);
    $('zBottom').classList.toggle('hidden', ludo || snake || tank);
    $('zMoves').classList.toggle('hidden', ludo || snake || tank);
    if (tank) { $('zBoard').classList.add('hidden'); $('zTBoard').classList.add('hidden'); $('zPromo').classList.add('hidden'); renderTank(r); }
    else if (snake) { $('zBoard').classList.add('hidden'); $('zTBoard').classList.add('hidden'); $('zPromo').classList.add('hidden'); renderSnake(r); }
    else if (ludo) { $('zBoard').classList.add('hidden'); $('zTBoard').classList.add('hidden'); $('zPromo').classList.add('hidden'); renderLudo(r); }
    else {
    zSeat($('zTop'), r, me === 'b' ? 'w' : 'b');
    zSeat($('zBottom'), r, me === 'b' ? 'b' : 'w');

    const ttt = r.game === 'ttt';
    $('zBoard').classList.toggle('hidden', ttt);
    $('zTBoard').classList.toggle('hidden', !ttt);
    if (ttt) {
      // Tic-tac-toe board
      const mine = me ? (me === 'w' ? 'X' : 'O') : '';
      const can = z.online && r.state === 'playing' && me === r.turn;
      const win = new Set(r.line || []);
      zTCells.forEach((cell, i) => {
        const m = r.board[i] === '.' ? '' : r.board[i];
        const free = !m && can;
        let cls = free ? 'can' : '';
        if (win.has(i)) cls += ' win';
        else if (r.last && r.last[0] === i) cls += ' last';
        cell.className = cls;
        cell.dataset.mine = free ? mine : '';
        if (cell.textContent !== m) cell.textContent = m;
        const where = ['top', 'middle', 'bottom'][Math.floor(i / 3)] + ' ' + ['left', 'center', 'right'][i % 3];
        cell.setAttribute('aria-label', where + (m ? ' ' + m : free ? ' empty, click to play' : ' empty'));
      });
    }
    // Chess board
    const targets = new Set(ttt ? [] : zFrom(zSel).map((m) => m.to));
    if (!ttt) zCells.forEach((cell, n) => {
      const sq = zAt(n), p = r.board[sq], kind = p.toLowerCase(), color = p === kind ? 'b' : 'w';
      const movable = zFrom(sq).length > 0;
      let cls = ((sq >> 3) + sq) % 2 ? 'dark' : '';
      if (r.last && r.last.includes(sq)) cls += ' last';
      if (r.check && kind === 'k' && color === r.turn) cls += ' check';
      if (sq === zSel) cls += ' sel';
      if (targets.has(sq)) cls += ' to' + (p === '.' ? '' : ' full');
      if (movable || targets.has(sq)) cls += ' can';
      cell.className = cls;
      cell.draggable = movable;
      cell.setAttribute('aria-label', zSquareName(sq) + (p === '.' ? '' : (color === 'w' ? ' white ' : ' black ') + PIECE_NAME[kind]));
      const want = p === '.' ? '' : p;
      if ((cell.dataset.p || '') !== want) {
        cell.dataset.p = want; cell.textContent = '';
        if (want) cell.appendChild(el('span', 'zp ' + color, PIECE[kind] + '\uFE0E'));
      }
    });

    // A pawn reached the end: choose the new piece.
    $('zPromo').classList.toggle('hidden', !zPromo); $('zPromo').textContent = '';
    if (zPromo) {
      $('zPromo').appendChild(el('span', '', 'Change pawn to:'));
      for (const k of ['q', 'r', 'b', 'n']) {
        const b = el('button', 'secondary', PIECE[k] + '\uFE0E');
        b.title = PIECE_NAME[k]; b.setAttribute('aria-label', PIECE_NAME[k]);
        const m = { ...zPromo, promo: k };
        b.onclick = () => zMove(m);
        $('zPromo').appendChild(b);
      }
    }

    // Moves: one line, the newest is always in view.
    const list = r.moves.map((m, i) => (i % 2 ? m : i / 2 + 1 + '. ' + m)).join(' ');
    $('zMoves').textContent = list ? '‎' + list + '‎' : '';

    // What is going on, and the buttons.
    const acts = $('zActs'); acts.textContent = '';
    const add = (label, fn, main, off) => {
      const b = el('button', 'secondary' + (main ? ' main' : ''), label);
      b.onclick = fn; b.disabled = !!off || !z.online; acts.appendChild(b);
    };
    let info = '';
    if (r.state === 'waiting') info = 'Waiting for someone to join. Everyone on the network can see this room.';
    else if (r.state === 'over' && r.result) info = r.result.text;
    else if (r.drawBy && me) info = r.drawBy === me ? 'You offered a draw.' : r[r.drawBy].name + ' offers a draw.';
    if ($('zInfo').textContent !== info) $('zInfo').textContent = info;
    if (me && r.state === 'playing') {
      if (r.drawBy && r.drawBy !== me) {
        add('Accept draw', () => zAct({ a: 'draw' }), true);
        add('No', () => zAct({ a: 'nodraw' }));
      } else if (r.game !== 'ttt') add('Offer draw', () => zAct({ a: 'draw' }), false, r.drawBy === me);
      add(zAsk === 'resign' ? 'Sure? Give up' : 'Give up', () => zSure('resign', { a: 'resign' }));
    }
    if (me && r.state === 'over' && r.w && r.b) {
      const ready = r.again.includes(me);
      const label = ready ? 'Waiting for the other player…' : r.again.length ? 'Play again (they are ready)' : 'Play again';
      add(label, () => zAct({ a: 'again' }), true, ready);
    }
    if (!me && (!r.w || !r.b)) add('Take the free place', () => zAct({ a: 'join', id: r.id }), true);
    if (me && r.state === 'waiting') add('🤖 Play the bot now', () => zAct({ a: 'bot' }), true);

    }
    // Room chat
    const newest = r.chat[r.chat.length - 1];
    const last = newest ? r.id + ':' + newest.n : '';
    if (last !== zLastLine) {
      zLastLine = last;
      const box = $('zLines');
      box.textContent = '';
      for (const l of r.chat) {
        const d = el('div', 'zl' + (l.from ? '' : ' sys'));
        if (l.from) d.append(el('b', '', l.from === state.me.id ? 'You' : l.name), ': ');
        d.append(l.text);
        d.title = new Date(l.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        box.appendChild(d);
      }
      if (newest && newest.from === state.me.id) zStick = true;
      if (zStick) box.scrollTop = box.scrollHeight;
    } else if (!last) $('zLines').textContent = '';
    $('zSend').disabled = !z.online;
  }

  // ── Snake ──
  const SNAKE_COLORS = ['#d0453f', '#3f9e5c', '#d6a91c', '#3f74c4'];
  let sCount = null; // { left, at } for the countdown
  function sTick() {
    const c = document.getElementById('zSCount');
    if (!c || !sCount) return;
    const left = sCount.left - (Date.now() - sCount.at);
    c.textContent = left > 0 ? String(Math.ceil(left / 1000)) : 'Go!';
  }
  setInterval(sTick, 200);
  /** Which way I want to go (sent to the room owner's computer). */
  function sTurn(d) {
    const r = state && state.zone && state.zone.room;
    if (!r || !r.snake || r.state !== 'playing' || zLudoSeat(r) < 0) return;
    zAct({ a: 'turn', d });
  }
  for (const b of document.querySelectorAll('#zSPad button')) b.onclick = () => sTurn(b.dataset.d);
  const S_KEYS = { ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r', w: 'u', s: 'd', a: 'l', d: 'r', W: 'u', S: 'd', A: 'l', D: 'r' };
  document.addEventListener('keydown', (e) => {
    const r = state && state.zone && state.zone.room;
    if (screen !== 'zone' || !zShowRoom || !r || !r.snake || r.state !== 'playing') return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const d = S_KEYS[e.key];
    if (!d) return;
    e.preventDefault();
    sTurn(d);
  });

  function renderSnake(r) {
    const z = state.zone, S = r.snake, mine = zLudoSeat(r);
    // Players and their lengths
    const pl = $('zLPlayers'); pl.textContent = '';
    S.seats.forEach((p, i) => {
      if (!p) return;
      const sn = S.snakes[i];
      const span = el('span', 'pl');
      let dot;
      if (state.plain) dot = el('span', 'zmk', PLAIN_SNAKE[i].split(' ')[0]); // the pattern's mark
      else { dot = el('span', 'dot lp p' + i); dot.style.width = dot.style.height = '10px'; }
      const out = r.state === 'playing' && sn && !sn.alive;
      span.append(dot, (p.id === state.me.id ? 'You' : p.name) + (sn ? ' · ' + sn.score : '') + (out ? ' (out)' : '') + (p.online ? '' : ' (reconnecting…)'));
      pl.appendChild(span);
    });
    // Board
    const cv = $('zSBoard'), ctx = cv.getContext('2d');
    const px = Math.max(240, Math.round(cv.clientWidth * (window.devicePixelRatio || 1))) || 480;
    if (cv.width !== px) { cv.width = px; cv.height = px; }
    const cs = px / S.w;
    ctx.clearRect(0, 0, px, px);
    const ink = getComputedStyle($('zone')).getPropertyValue('--ink') || '#888';
    ctx.globalAlpha = 0.06; ctx.fillStyle = ink;
    for (let y = 0; y < S.h; y++) for (let x = (y % 2); x < S.w; x += 2) ctx.fillRect(x * cs, y * cs, cs, cs);
    ctx.globalAlpha = 1;
    // Food
    const paper = getComputedStyle($('zone')).getPropertyValue('--paper') || '#000';
    const plain = !!state.plain;
    for (const f of S.food) {
      const x = (f % S.w) * cs, y = Math.floor(f / S.w) * cs;
      if (plain) {
        // Plain: a ring in the theme colour
        ctx.strokeStyle = ink; ctx.lineWidth = Math.max(1, cs * 0.12);
        ctx.beginPath(); ctx.arc(x + cs / 2, y + cs / 2, cs * 0.3, 0, Math.PI * 2); ctx.stroke();
        continue;
      }
      ctx.fillStyle = '#e05a4f';
      ctx.beginPath(); ctx.arc(x + cs / 2, y + cs / 2 + cs * 0.05, cs * 0.36, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#4caf50'; ctx.fillRect(x + cs * 0.48, y + cs * 0.08, cs * 0.12, cs * 0.22);
    }
    // Snakes
    const cell = (x, y, pad) => {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x + pad, y + pad, cs - pad * 2, cs - pad * 2, cs * 0.3); else ctx.rect(x + pad, y + pad, cs - pad * 2, cs - pad * 2);
    };
    S.snakes.forEach((sn, i) => {
      if (!sn || !sn.alive) return;
      sn.body.forEach((c, k) => {
        const x = (c % S.w) * cs, y = Math.floor(c / S.w) * cs, pad = k === 0 ? 0.5 : 1.5;
        if (plain) {
          // Plain: one theme colour; the body pattern tells the snakes apart (the head is always solid).
          ctx.fillStyle = ink; ctx.strokeStyle = ink; ctx.globalAlpha = 1;
          const kind = k === 0 ? 0 : i;
          if (kind === 0) { cell(x, y, pad); ctx.fill(); }
          else if (kind === 1) { ctx.lineWidth = Math.max(1, cs * 0.14); cell(x, y, pad + cs * 0.08); ctx.stroke(); }
          else if (kind === 2) { ctx.beginPath(); ctx.arc(x + cs / 2, y + cs / 2, cs * 0.24, 0, Math.PI * 2); ctx.fill(); }
          else { ctx.globalAlpha = 0.4; cell(x, y, pad); ctx.fill(); }
          return;
        }
        ctx.fillStyle = SNAKE_COLORS[i];
        ctx.globalAlpha = k === 0 ? 1 : Math.max(0.55, 1 - k * 0.02);
        cell(x, y, pad);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      // Eyes on the head, looking where it goes
      const h = sn.body[0];
      if (h === undefined) return;
      const hx = (h % S.w) * cs + cs / 2, hy = Math.floor(h / S.w) * cs + cs / 2;
      const off = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] }[sn.dir] || [1, 0];
      const side = [off[1], off[0]];
      ctx.fillStyle = plain ? paper : '#fff';
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(hx + off[0] * cs * 0.18 + side[0] * sgn * cs * 0.2, hy + off[1] * cs * 0.18 + side[1] * sgn * cs * 0.2, cs * 0.12, 0, Math.PI * 2);
        ctx.fill();
      }
      if (i === mine) { ctx.strokeStyle = ink; ctx.lineWidth = Math.max(1, cs * 0.08); ctx.strokeRect((h % S.w) * cs + 1, Math.floor(h / S.w) * cs + 1, cs - 2, cs - 2); }
    });

    // What is going on
    const players = S.seats.filter(Boolean).length;
    const box = $('zInfo'); box.textContent = '';
    sCount = null;
    if (r.state === 'waiting') box.append('Waiting for players: ' + players + ' of ' + S.size + ' are in. The game starts by itself when all ' + S.size + ' have joined.');
    else if (r.state === 'over') box.append(r.result ? r.result.text : 'Game over.');
    else if (S.countdown > 0) {
      box.append('Get ready… ');
      box.appendChild(el('span', '', '')).id = 'zSCount';
      sCount = { left: S.countdown, at: Date.now() };
      sTick();
    } else if (mine >= 0 && S.snakes[mine] && !S.snakes[mine].alive) box.append('You crashed. Watch the others finish.');
    else if (mine >= 0) box.append('Arrow keys or W A S D to steer. No walls: go off one side, come back on the other.');
    else box.append('You are watching.');

    // Buttons
    const acts = $('zActs'); acts.textContent = '';
    const add = (label, fn, main, off) => {
      const b = el('button', 'secondary' + (main ? ' main' : ''), label);
      b.onclick = fn; b.disabled = !!off || !z.online; acts.appendChild(b);
    };
    const alive = mine >= 0 && S.snakes[mine] && S.snakes[mine].alive;
    $('zSPad').style.visibility = r.state === 'playing' && alive ? 'visible' : 'hidden';
    if (r.state === 'playing' && alive) add(zAsk === 'resign' ? 'Sure? Give up' : 'Give up', () => zSure('resign', { a: 'resign' }));
    if (r.state === 'over' && mine >= 0) {
      const ready = S.again.includes(mine);
      add(ready ? 'Waiting for the others…' : 'Play again', () => zAct({ a: 'again' }), true, ready || players < 2);
    }
    if (mine < 0 && r.state !== 'playing' && players < S.size) add('Take a free place', () => zAct({ a: 'join', id: r.id }), true);
    if (mine >= 0 && r.state === 'waiting') add('🤖 Bots take the free places', () => zAct({ a: 'bot', fill: true }), true);
  }

  // ── Tank Battle ──
  let kSeen = '';        // the turn on screen (the sliders start from my tank's last shot once per turn)
  let kAnim = null;      // { key, at }: the last shell flying across the field
  let kTimer = 0;
  function kMine(r) { return r && r.tank ? zLudoSeat(r) : -1; }
  function kMyTurn(r) {
    const K = r && r.tank, mine = kMine(r);
    return !!K && r.state === 'playing' && mine >= 0 && K.turn === mine && K.tanks[mine] && K.tanks[mine].alive;
  }
  function kFire() {
    const r = state.zone.room;
    if (!kMyTurn(r)) return;
    zAct({ a: 'fire', angle: Number($('zKAngle').value), power: Number($('zKPower').value) });
  }
  function kDrive(d) { const r = state.zone.room; if (kMyTurn(r) && r.tank.fuel > 0) zAct({ a: 'drive', d }); }
  $('zKFire').onclick = kFire;
  $('zKLeft').onclick = () => kDrive(-1);
  $('zKRight').onclick = () => kDrive(1);
  const kShow = () => {
    $('zKAngleV').textContent = $('zKAngle').value + '°';
    $('zKPowerV').textContent = $('zKPower').value;
    if (state && state.zone && state.zone.room && state.zone.room.tank) kDraw(state.zone.room);
  };
  $('zKAngle').oninput = kShow;
  $('zKPower').oninput = kShow;
  document.addEventListener('keydown', (e) => {
    const r = state && state.zone && state.zone.room;
    if (screen !== 'zone' || !zShowRoom || !kMyTurn(r)) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'range' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowLeft') kDrive(-1);
    else if (e.key === 'ArrowRight') kDrive(1);
    else if (e.key === 'ArrowUp') { $('zKAngle').value = Number($('zKAngle').value) + step; kShow(); }
    else if (e.key === 'ArrowDown') { $('zKAngle').value = Number($('zKAngle').value) - step; kShow(); }
    else if (e.key === 'PageUp' || e.key === '+') { $('zKPower').value = Number($('zKPower').value) + step; kShow(); }
    else if (e.key === 'PageDown' || e.key === '-') { $('zKPower').value = Number($('zKPower').value) - step; kShow(); }
    else if (e.key === ' ' || e.key === 'Enter') kFire();
    else return;
    e.preventDefault();
  });

  /** The field: hills, tanks with their barrels, the last shell's way (flying, then dotted) and the explosion. */
  function kDraw(r) {
    const K = r.tank, cv = $('zKBoard'), ctx = cv.getContext('2d');
    const pxW = Math.max(300, Math.round(cv.clientWidth * (window.devicePixelRatio || 1))) || 600;
    const pxH = Math.round(pxW / 3);
    if (cv.width !== pxW) { cv.width = pxW; cv.height = pxH; }
    const cx = pxW / K.w, cy = pxH / K.h;
    const X = (x) => x * cx + cx / 2, Y = (y) => pxH - y * cy;
    const ink = getComputedStyle($('zone')).getPropertyValue('--ink') || '#888';
    const plain = !!state.plain;
    ctx.clearRect(0, 0, pxW, pxH);
    // Ground
    ctx.fillStyle = plain ? ink : '#6b8f4e'; ctx.globalAlpha = plain ? 0.35 : 0.9;
    ctx.beginPath(); ctx.moveTo(0, pxH);
    K.ground.forEach((g, x) => { ctx.lineTo(x * cx, Y(g)); ctx.lineTo((x + 1) * cx, Y(g)); });
    ctx.lineTo(pxW, pxH); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
    // The last shell: flying across the field for a moment, then a dotted line
    const last = K.last;
    if (last && last.path.length > 1) {
      const key = r.moves.length + ':' + last.by;
      if (!kAnim || kAnim.key !== key) kAnim = { key, at: Date.now() };
      const n = last.path.length / 2;
      const shown = Math.min(n, Math.ceil(((Date.now() - kAnim.at) / 1200) * n));
      ctx.fillStyle = ink;
      for (let i = 0; i < shown; i += 1) { ctx.globalAlpha = i === shown - 1 && shown < n ? 1 : 0.45; ctx.fillRect(X(last.path[i * 2]) - 1.5, Y(last.path[i * 2 + 1]) - 1.5, 3, 3); }
      ctx.globalAlpha = 1;
      if (shown >= n && last.boom) {
        ctx.fillStyle = plain ? ink : '#f2a23a'; ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.arc(X(last.boom[0]), Y(last.boom[1]), cx * 3, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      }
      clearTimeout(kTimer);
      if (shown < n) kTimer = setTimeout(() => { const rr = state.zone.room; if (rr && rr.tank) kDraw(rr); }, 40);
    }
    // Tanks: a body, a turret and the barrel at the angle (mine follows the slider on my turn)
    const mine = kMine(r);
    K.tanks.forEach((t, i) => {
      if (!t || !t.alive) return;
      const x = X(t.x), y = Y(K.ground[t.x]);
      const ang = (i === mine && kMyTurn(r) ? Number($('zKAngle').value) : t.angle) * Math.PI / 180;
      ctx.fillStyle = plain ? ink : SNAKE_COLORS[i]; ctx.strokeStyle = ctx.fillStyle;
      ctx.fillRect(x - cx * 1.2, y - cy * 0.9, cx * 2.4, cy * 0.9);
      ctx.beginPath(); ctx.arc(x, y - cy * 0.9, cx * 0.7, Math.PI, 0); ctx.fill();
      ctx.lineWidth = Math.max(2, cx * 0.35);
      ctx.beginPath(); ctx.moveTo(x, y - cy * 1.1); ctx.lineTo(x + Math.cos(ang) * cx * 2.4, y - cy * 1.1 - Math.sin(ang) * cx * 2.4); ctx.stroke();
      if (K.turn === i && r.state === 'playing') { ctx.font = Math.round(cy * 1.4) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('▼', x, y - cy * 2.6); }
      // Health bar
      ctx.globalAlpha = 0.3; ctx.fillRect(x - cx * 1.5, y + 2, cx * 3, 3); ctx.globalAlpha = 1;
      ctx.fillRect(x - cx * 1.5, y + 2, cx * 3 * t.hp / 100, 3);
    });
    // Wind
    ctx.fillStyle = ink; ctx.font = Math.round(Math.max(11, cy * 1.1)) + 'px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(K.wind === 0 ? 'No wind' : 'Wind ' + (K.wind > 0 ? '→ ' : '← ') + Math.abs(K.wind), 6, Math.max(14, cy * 1.4));
  }

  function renderTank(r) {
    const z = state.zone, K = r.tank, mine = kMine(r);
    // Players and their health
    const pl = $('zLPlayers'); pl.textContent = '';
    K.seats.forEach((p, i) => {
      if (!p) return;
      const t = K.tanks[i];
      const span = el('span', 'pl');
      let dot;
      if (state.plain) dot = el('span', 'zmk', String(i + 1));
      else { dot = el('span', 'dot lp p' + i); dot.style.width = dot.style.height = '10px'; }
      span.append(dot, (p.id === state.me.id ? 'You' : p.name) + (t ? (t.alive ? ' · ' + t.hp + ' hp' : ' (out)') : '') + (p.online ? '' : ' (reconnecting…)'));
      pl.appendChild(span);
    });
    // On a new turn of mine, the sliders start from my last shot.
    const turnKey = r.id + ':' + r.moves.length + ':' + K.turn;
    if (turnKey !== kSeen) {
      kSeen = turnKey;
      const t = mine >= 0 ? K.tanks[mine] : null;
      if (t) { $('zKAngle').value = t.angle; $('zKPower').value = t.power; }
      $('zKAngleV').textContent = $('zKAngle').value + '°';
      $('zKPowerV').textContent = $('zKPower').value;
    }
    kDraw(r);
    const my = kMyTurn(r);
    for (const id of ['zKAngle', 'zKPower', 'zKFire']) $(id).disabled = !my || !z.online;
    $('zKLeft').disabled = $('zKRight').disabled = !my || !z.online || K.fuel <= 0;
    $('zKCtl').style.visibility = mine >= 0 && r.state === 'playing' ? 'visible' : 'hidden';
    // What is going on
    const players = K.seats.filter(Boolean).length;
    const box = $('zInfo'); box.textContent = '';
    const turnName = K.seats[K.turn] ? (K.seats[K.turn].id === state.me.id ? 'Your' : K.seats[K.turn].name + "'s") : '';
    if (r.state === 'waiting') box.append('Waiting for players: ' + players + ' of ' + K.size + ' are in. The game starts by itself when all ' + K.size + ' have joined.');
    else if (r.state === 'over') box.append(r.result ? r.result.text : 'Game over.');
    else if (my) box.append('Your turn: aim with the angle (↑ ↓, 90 = up), set the power (+ −), drive with ◀ ▶ (' + K.fuel + ' left), then Fire (Space). ' + Math.ceil(K.turnLeft / 1000) + ' s');
    else if (mine >= 0 && K.tanks[mine] && !K.tanks[mine].alive) box.append('Your tank is out. Watch the others finish.');
    else box.append(turnName + ' turn.');
    // Buttons
    const acts = $('zActs'); acts.textContent = '';
    const add = (label, fn, main, off) => {
      const b = el('button', 'secondary' + (main ? ' main' : ''), label);
      b.onclick = fn; b.disabled = !!off || !z.online; acts.appendChild(b);
    };
    const alive = mine >= 0 && K.tanks[mine] && K.tanks[mine].alive;
    if (r.state === 'playing' && alive) add(zAsk === 'resign' ? 'Sure? Give up' : 'Give up', () => zSure('resign', { a: 'resign' }));
    if (r.state === 'over' && mine >= 0) {
      const ready = K.again.includes(mine);
      add(ready ? 'Waiting for the others…' : 'Play again', () => zAct({ a: 'again' }), true, ready || players < 2);
    }
    if (mine < 0 && r.state !== 'playing' && players < K.size) add('Take a free place', () => zAct({ a: 'join', id: r.id }), true);
    if (mine >= 0 && r.state === 'waiting') add('🤖 Bots take the free places', () => zAct({ a: 'bot', fill: true }), true);
  }

  // ── Ludo ──
  const LUDO_NAMES = ['Red', 'Green', 'Yellow', 'Blue'];
  const lName = (i) => (state.plain ? PLAIN_LUDO[i] : LUDO_NAMES[i]);
  const DIE = ['', '\u2680', '\u2681', '\u2682', '\u2683', '\u2684', '\u2685'];
  // The 52 squares of the track, as [row, col] on a 15 x 15 board, starting at Red's start.
  const L_TRACK = [[6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],[1,8],[2,8],[3,8],[4,8],[5,8],
    [6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],[8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],
    [14,8],[14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0],[6,0]];
  const L_START = [0, 13, 26, 39];
  const L_STARS = [8, 21, 34, 47];
  // Each colour's own path to the middle (places 51–55) and its spot in the middle (56).
  const L_HOME = [
    [[7,1],[7,2],[7,3],[7,4],[7,5]], [[1,7],[2,7],[3,7],[4,7],[5,7]],
    [[7,13],[7,12],[7,11],[7,10],[7,9]], [[13,7],[12,7],[11,7],[10,7],[9,7]],
  ];
  const L_DONE = [[7,6],[6,7],[7,8],[8,7]];
  const L_YARD = [[0,0],[0,9],[9,9],[9,0]];
  const L_SPOTS = [[1,1],[1,4],[4,1],[4,4]];
  /** Where a piece is drawn: [row, col]. */
  function lCell(seat, piece, p) {
    if (p < 0) { const [r0, c0] = L_YARD[seat], [dr, dc] = L_SPOTS[piece]; return [r0 + dr, c0 + dc]; }
    if (p <= 50) return L_TRACK[(L_START[seat] + p) % 52];
    if (p <= 55) return L_HOME[seat][p - 51];
    return L_DONE[seat];
  }
  // Board squares, made once.
  const lCells = [];
  {
    const kind = Array.from({ length: 225 }, () => 'blank');
    const key = (rc) => rc[0] * 15 + rc[1];
    for (let s = 0; s < 4; s++) {
      const [r0, c0] = L_YARD[s];
      for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) kind[(r0 + r) * 15 + c0 + c] = 'c' + s + ' yard';
      for (const [dr, dc] of L_SPOTS) kind[(r0 + dr) * 15 + c0 + dc] = 'spot s' + s;
      for (const rc of L_HOME[s]) kind[key(rc)] = 'c' + s;
    }
    L_TRACK.forEach((rc, i) => { kind[key(rc)] = 'tr' + (L_STARS.includes(i) ? ' star' : ''); });
    L_START.forEach((i, s) => { kind[key(L_TRACK[i])] = 'c' + s + ' star'; });
    for (let r = 6; r <= 8; r++) for (let c = 6; c <= 8; c++) kind[r * 15 + c] = 'mid';
    L_DONE.forEach((rc, s) => { kind[key(rc)] = 'c' + s; });
    for (let i = 0; i < 225; i++) {
      const d = el('div');
      d.dataset.base = kind[i] === 'blank' ? '' : kind[i];
      d.className = d.dataset.base;
      d.onclick = () => lClick(i);
      lCells.push(d); $('zLBoard').appendChild(d);
    }
  }
  let lTargets = new Map(); // cell → piece to move
  function lClick(i) {
    const r = state.zone.room;
    if (!r || !r.ludo || !lTargets.has(i)) return;
    const piece = lTargets.get(i);
    zAct({ a: 'move', from: piece, to: piece, n: r.moves.length });
    lTargets = new Map();
  }

  let lTimer = null; // { left (ms), at (when we got it) }
  function lTick() {
    const t = document.getElementById('zLTimer');
    if (!t || !lTimer) return;
    const secs = Math.max(0, Math.ceil((lTimer.left - (Date.now() - lTimer.at)) / 1000));
    t.textContent = '⏱ ' + secs + ' s';
    t.classList.toggle('low', secs <= 10);
  }
  setInterval(lTick, 500);

  function renderLudo(r) {
    const z = state.zone, L = r.ludo, mine = zLudoSeat(r);
    // Players
    const pl = $('zLPlayers'); pl.textContent = '';
    L.seats.forEach((s, i) => {
      if (!s) return;
      const span = el('span', 'pl' + (r.state === 'playing' && L.turn === i ? ' now' : ''));
      let dot;
      if (state.plain) dot = el('span', 'zmk', PLAIN_LUDO[i].split(' ')[0]); // the player's shape
      else { dot = el('span', 'dot lp p' + i); dot.style.width = dot.style.height = '10px'; }
      span.append(dot, (s.id === state.me.id ? 'You' : s.name) + (s.online ? '' : ' (reconnecting…)'));
      const place = (L.places || []).indexOf(i);
      if (place >= 0) span.append(' ', el('span', 'zplace', ['1st', '2nd', '3rd', '4th'][place]));
      else if (r.state === 'playing' && !L.pieces[i].length) span.append(' (out)');
      pl.appendChild(span);
    });
    // Board: clear, then draw the pieces
    for (const d of lCells) { d.className = d.dataset.base; d.textContent = ''; }
    const myTurn = r.state === 'playing' && L.turn === mine && L.dice > 0 && z.online;
    lTargets = new Map();
    const at = new Map();
    L.pieces.forEach((list, seat) => list.forEach((p, piece) => {
      const [row, col] = lCell(seat, piece, p);
      const i = row * 15 + col;
      if (!at.has(i)) at.set(i, []);
      at.get(i).push({ seat, piece });
      if (myTurn && seat === mine && L.movable.includes(piece) && !lTargets.has(i)) lTargets.set(i, piece);
    }));
    for (const [i, list] of at) {
      const cell = lCells[i];
      // Show one piece per colour on a square, with a number when there are more.
      const bySeat = new Map();
      for (const x of list) bySeat.set(x.seat, (bySeat.get(x.seat) || 0) + 1);
      for (const [seat, n] of bySeat) {
        const tok = el('span', 'lp p' + seat + (lTargets.has(i) && seat === mine ? ' go' : ''), n > 1 ? String(n) : '');
        tok.title = lName(seat) + (n > 1 ? ' × ' + n : '');
        if (bySeat.size > 1) { tok.style.width = tok.style.height = '48%'; }
        cell.appendChild(tok);
      }
      if (lTargets.has(i)) cell.classList.add('can');
    }

    // What is going on
    const who = (i) => (L.seats[i] ? (L.seats[i].id === state.me.id ? 'You' : L.seats[i].name) + ' (' + lName(i) + ')' : lName(i));
    const players = L.seats.filter(Boolean).length;
    let info = '';
    if (r.state === 'waiting') info = 'Waiting for players: ' + players + ' of ' + L.size + ' are in. The game starts by itself when all ' + L.size + ' have joined.';
    else if (r.state === 'over') info = r.result ? r.result.text : 'Game over.';
    else {
      const lastRoll = L.last ? who(L.lastBy) + ' rolled ' + L.last : '';
      if (L.turn === mine) info = L.dice ? 'You rolled ' + L.dice + '. Click a highlighted piece.' : 'Your turn. Roll the dice.' + (lastRoll ? ' (' + lastRoll + ')' : '');
      else info = who(L.turn) + "'s turn." + (lastRoll ? ' ' + lastRoll + '.' : '');
    }
    const box = $('zInfo'); box.textContent = '';
    const shown = r.state === 'playing' ? (L.dice || L.last) : 0;
    if (shown) box.appendChild(el('span', 'zdie', DIE[shown] + '\uFE0E'));
    box.append(info);
    // Turn timer: counts down here; the room owner's computer skips the turn at 0.
    lTimer = r.state === 'playing' && L.turnLeft ? { left: L.turnLeft, at: Date.now() } : null;
    if (lTimer) { box.appendChild(el('span', '', '')).id = 'zLTimer'; lTick(); }

    // Buttons
    const acts = $('zActs'); acts.textContent = '';
    const add = (label, fn, main, off) => {
      const b = el('button', 'secondary' + (main ? ' main' : ''), label);
      b.onclick = fn; b.disabled = !!off || !z.online; acts.appendChild(b);
    };
    if (r.state === 'playing' && mine >= 0 && !(L.places || []).includes(mine)) {
      if (L.turn === mine && !L.dice) add('\uD83C\uDFB2 Roll', () => zAct({ a: 'roll' }), true);
      add(zAsk === 'resign' ? 'Sure? Give up' : 'Give up', () => zSure('resign', { a: 'resign' }));
    }
    if (r.state === 'over' && mine >= 0) {
      const ready = L.again.includes(mine);
      add(ready ? 'Waiting for the others…' : 'Play again', () => zAct({ a: 'again' }), true, ready || players < 2);
    }
    if (mine < 0 && r.state !== 'playing' && players < L.size) add('Take a free place', () => zAct({ a: 'join', id: r.id }), true);
    if (mine >= 0 && r.state === 'waiting') add('🤖 Bots take the free places', () => zAct({ a: 'bot', fill: true }), true);
  }

  function zSeat(box, r, c) {
    box.textContent = '';
    const s = r[c], mine = !!s && s.id === state.me.id;
    const mark = r.game === 'ttt' ? el('span', 'zmark', c === 'w' ? 'X' : 'O') : el('span', 'zpip ' + c);
    box.append(mark, el('span', 'nm', s ? (mine ? 'You' : s.name) : 'Free place'));
    if (s && !s.online) box.append(el('span', 'tag', 'reconnecting…'));
    if (r.state === 'playing' && r.turn === c) {
      box.append(el('span', 'turn', (mine ? 'Your turn' : 'Their turn') + (r.check ? ' · check' : '')));
    }
  }

  /** The game of a room (all rooms are chess for now). */
  const zGameOf = (room) => GAMES.find((g) => g.id === (room.game || 'chess')) || GAMES[0];

  /** "Your game" card: the room I am in, with Open (the board does not open by itself). */
  function renderMine(r) {
    const box = $('zMine'); box.textContent = '';
    box.classList.toggle('hidden', !r);
    if (!r) return;
    const me = zColor(r), g = zGameOf(r);
    let what = me ? 'You are playing' : 'You are watching';
    if (r.state === 'waiting') what = 'Waiting for someone to join';
    else if (r.state === 'over') what = r.result ? r.result.text : 'Game over';
    else if (r.snake && r.state === 'playing') what = r.snake.countdown > 0 ? 'Starting…' : 'Playing · ' + r.snake.snakes.filter((x) => x && x.alive).length + ' snakes left';
    else if (r.ludo && r.state === 'playing' && (r.ludo.places || []).includes(zLudoSeat(r))) what = 'You finished ' + ['1st', '2nd', '3rd', '4th'][r.ludo.places.indexOf(zLudoSeat(r))] + ' · others still playing';
    else if (r.ludo && r.state === 'playing' && r.ludo.turn === zLudoSeat(r)) what = 'Your turn';
    else if (r.tank && r.state === 'playing') what = r.tank.turn === zLudoSeat(r) ? 'Your turn: aim and fire' : 'Playing · ' + r.tank.tanks.filter((x) => x && x.alive).length + ' tanks left';
    else if (me && !r.ludo && r.turn === me) what = 'Your turn' + (r.check ? ' · check' : '');
    else if (me && r.drawBy && r.drawBy !== me) what = 'They offer a draw';
    const mid = el('div', 'mid');
    const t = el('div', 'title'); t.append(el('span', 'zgi', g.icon + '︎'), r.name);
    mid.append(t, el('div', 'sub', what));
    const open = el('button', 'secondary main', 'Open');
    open.onclick = () => { zShowRoom = true; renderZone(); };
    const leave = el('button', 'secondary', zAsk === 'leave' ? 'Sure? Leave' : 'Leave');
    leave.title = 'Leave this room';
    leave.onclick = () => { if (zPlaying(r)) zSure('leave', { a: 'leave' }); else zAct({ a: 'leave' }); };
    box.append(mid, open, leave);
  }

  function renderGames(rooms) {
    const box = $('zGames'); box.textContent = '';
    for (const g of GAMES) {
      const n = rooms.filter((r) => zGameOf(r).id === g.id && r.open).length;
      const row = el('div', 'zgame' + (zGameFilter === g.id ? ' on' : ''));
      const mid = el('div', 'mid');
      mid.append(el('div', 'title', g.name), el('div', 'sub', g.about + ' · ' + (n ? n + ' open room' + (n > 1 ? 's' : '') : 'no open rooms')));
      row.append(el('div', 'gi', g.icon + '︎'), mid);
      row.title = 'Show ' + g.name + ' rooms';
      row.onclick = () => { zGameFilter = g.id; $('zGame').value = g.id; zSides(); renderZone(); };
      box.appendChild(row);
    }
  }

  function renderRooms(rooms) {
    const rows = $('zRows'); rows.textContent = '';
    const g = GAMES.find((x) => x.id === zGameFilter) || GAMES[0];
    $('zRoomsTitle').textContent = g.name + ' rooms';
    const mine = state.zone.room && state.zone.room.id;
    const list = rooms.filter((r) => zGameOf(r).id === g.id && r.id !== mine);
    if (!list.length) rows.appendChild(el('div', 'empty', 'No ' + g.name.toLowerCase() + ' rooms yet. Create one above, and everyone on your network will see it here.'));
    for (const r of list) {
      const row = el('div', 'zrow'), mid = el('div', 'mid');
      const t = el('div', 'title'); t.append(el('span', 'zgi', g.icon + '︎'), r.name);
      mid.append(
        t,
        el('div', 'sub', (r.state === 'playing' ? r.players.join(' and ')
          : r.open ? (r.size ? 'Waiting for players: ' + r.players.length + ' of ' + r.size : 'Waiting for a player') : 'Finished') +
          (r.watching ? ' · ' + r.watching + ' watching' : ''))
      );
      const b = el('button', 'secondary' + (r.open ? ' main' : ''), r.open ? 'Join' : 'Watch');
      const busy = zPlaying(state.zone.room);
      b.disabled = busy;
      b.title = busy ? 'Finish or leave your game first' : mine ? 'Leaves your current room' : '';
      b.onclick = () => { zShowRoom = true; zAct({ a: 'join', id: r.id }); };
      row.append(mid, b); rows.appendChild(row);
    }
  }

  function zSend() {
    const t = $('zText').value.trim();
    if (!t || !state.zone.online) return;
    zAct({ a: 'say', text: t }); $('zText').value = '';
  }
  $('zLines').addEventListener('scroll', () => {
    const b = $('zLines');
    if (b.clientHeight) zStick = b.scrollHeight - b.scrollTop - b.clientHeight < 40;
  });
  new ResizeObserver(() => { if (zStick) $('zLines').scrollTop = $('zLines').scrollHeight; }).observe($('zLines'));
  $('zSend').onclick = zSend;
  $('zText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); zSend(); } });
  $('zCreate').onclick = () => { zShowRoom = true; zAct({ a: 'create', side: $('zSide').value, game: $('zGame').value,
    players: ['ludo', 'snake', 'tanks'].includes($('zGame').value) ? Number($('zPlayers').value) : undefined }); };
  // A room of my own where the bot (or bots) take the other seats at once.
  $('zBot').onclick = () => { $('zCreate').onclick(); zAct({ a: 'bot', fill: true }); };
  $('zGame').onchange = () => { zGameFilter = $('zGame').value; zSides(); renderZone(); };
  $('zoneBtn').onclick = () => { zShowRoom = false; vscode.postMessage({ type: 'zone', open: true }); };
  $('zBack').onclick = () => {
    // Board → lobby; lobby → chats.
    if (zShowRoom && state.zone.room) { zShowRoom = false; renderZone(); return; }
    vscode.postMessage({ type: 'zone', open: false });
  };
  $('zLeave').onclick = () => {
    const r = state.zone.room;
    // Ask first only when leaving ends a game.
    if (zColor(r) && r.state === 'playing') zSure('leave', { a: 'leave' }); else zAct({ a: 'leave' });
  };
`;
