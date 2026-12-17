// LanHub screen sharing: a viewer's window. Asks the sharer for the picture and shows it.
// Remote control: "Ask for control" → the sharer clicks Allow → this window's mouse and keys
// go to the sharer's screen, until either side stops it.
'use strict';
const $ = (id) => document.getElementById(id);
const video = $('v');
let pc = null;
let chan = null;
let playing = false;
/** 'off' | 'asking' | 'on' */
let control = 'off';
let noteTimer = null;

function waitIce(p) {
  return new Promise((resolve) => {
    if (p.iceGatheringState === 'complete') return resolve();
    const done = () => {
      if (p.iceGatheringState === 'complete') {
        p.removeEventListener('icegatheringstatechange', done);
        resolve();
      }
    };
    p.addEventListener('icegatheringstatechange', done);
    setTimeout(resolve, 2500);
  });
}

async function connect() {
  $('msg').textContent = 'Connecting…';
  pc?.close();
  pc = new RTCPeerConnection({ iceServers: [] });
  pc.addTransceiver('video', { direction: 'recvonly' });
  // Their computer's sound too (a sharer with an older LanHub simply sends none).
  pc.addTransceiver('audio', { direction: 'recvonly' });
  chan = pc.createDataChannel('control', { ordered: true });
  chan.onmessage = (e) => {
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (m && m.t === 'control') setControl(m.on ? 'on' : 'off', m.on ? '' : whyText(m.why));
  };
  chan.onclose = () => setControl('off', '');
  // Picture and sound in one stream, so they play together.
  const remote = new MediaStream();
  pc.ontrack = (e) => {
    remote.addTrack(e.track);
    if (video.srcObject !== remote) video.srcObject = remote;
    if (e.track.kind === 'audio') {
      $('snd').classList.remove('hidden');
      showSound();
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') $('msg').textContent = 'The connection was lost.';
  };
  await pc.setLocalDescription(await pc.createOffer());
  await waitIce(pc);
  window.share.send({ type: 'offer', sdp: pc.localDescription.sdp });
}

function whyText(why) {
  if (control === 'on') return why === 'back' ? 'They took control back.' : 'Control ended.';
  if (control !== 'asking') return '';
  if (why === 'window') return 'Control works only when they share their whole screen.';
  if (why === 'busy') return 'Someone else is asking or in control.';
  return 'They said no.';
}

function note(text) {
  clearTimeout(noteTimer);
  $('note').textContent = text;
  if (text) noteTimer = setTimeout(() => ($('note').textContent = ''), 6000);
}

function setControl(state, text) {
  if (control === 'on' && state !== 'on') letGo();
  control = state;
  document.body.classList.toggle('control', state === 'on');
  document.body.classList.toggle('asking', state === 'asking');
  const b = $('ctl');
  b.disabled = state === 'asking';
  b.classList.toggle('on', state === 'on');
  b.textContent = state === 'on' ? '■ Stop control' : state === 'asking' ? 'Waiting for them to allow…' : '🖱 Ask for control';
  if (state === 'on') {
    note('You are in control. Click the picture, then use your mouse and keyboard.');
    video.focus();
  } else note(text);
}

function say(m) {
  if (chan && chan.readyState === 'open') chan.send(JSON.stringify(m));
}

$('ctl').onclick = () => {
  if (control === 'on') {
    say({ t: 'release' });
    setControl('off', 'You stopped control.');
  } else if (control === 'off') {
    if (!chan || chan.readyState !== 'open') return note('Not connected yet.');
    say({ t: 'ask' });
    setControl('asking', '');
  }
};

// ── Sending the mouse and keys (only while in control) ──
/** Where the pointer is on their screen, 0..1 (the picture may have black bars around it). */
function onPicture(e) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const r = video.getBoundingClientRect();
  const k = Math.min(r.width / vw, r.height / vh);
  const w = vw * k;
  const h = vh * k;
  const x = (e.clientX - (r.left + (r.width - w) / 2)) / w;
  const y = (e.clientY - (r.top + (r.height - h) / 2)) / h;
  return x >= 0 && y >= 0 && x <= 1 && y <= 1 ? { x, y } : null;
}
let pending = null;
let frame = 0;
function flushMove() {
  cancelAnimationFrame(frame);
  frame = 0;
  if (pending) say({ t: 'm', x: pending.x, y: pending.y });
  pending = null;
}
const held = new Set();
const buttons = new Set();
function letGo() {
  for (const c of held) say({ t: 'k', c, down: false });
  for (const b of buttons) say({ t: 'u', b });
  held.clear();
  buttons.clear();
}

video.addEventListener('mousemove', (e) => {
  if (control !== 'on') return;
  const p = onPicture(e);
  if (!p) return;
  pending = p;
  if (!frame) frame = requestAnimationFrame(flushMove);
});
video.addEventListener('mousedown', (e) => {
  if (control !== 'on' || e.button > 2) return;
  const p = onPicture(e);
  if (!p) return;
  e.preventDefault();
  video.focus();
  pending = p;
  flushMove();
  buttons.add(e.button);
  say({ t: 'd', b: e.button });
});
window.addEventListener('mouseup', (e) => {
  if (control !== 'on' || !buttons.has(e.button)) return;
  const p = onPicture(e);
  if (p) {
    pending = p;
    flushMove();
  }
  buttons.delete(e.button);
  say({ t: 'u', b: e.button });
});
video.addEventListener(
  'wheel',
  (e) => {
    if (control !== 'on') return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY;
    say({ t: 'w', dy: Math.max(-2400, Math.min(2400, dy)) });
  },
  { passive: false }
);
video.addEventListener('contextmenu', (e) => {
  if (control === 'on') e.preventDefault();
});
window.addEventListener('keydown', (e) => {
  if (control !== 'on' || !e.keyCode || e.keyCode > 254) return;
  e.preventDefault();
  held.add(e.keyCode);
  say({ t: 'k', c: e.keyCode, down: true });
});
window.addEventListener('keyup', (e) => {
  if (control !== 'on' || !e.keyCode || e.keyCode > 254) return;
  e.preventDefault();
  held.delete(e.keyCode);
  say({ t: 'k', c: e.keyCode, down: false });
});
// Leaving this window lets go of keys and buttons, so nothing stays pressed on their side.
window.addEventListener('blur', letGo);

// ── Picture ──
video.addEventListener('playing', () => {
  $('msg').textContent = '';
  if (!playing) {
    playing = true;
    window.share.send({ type: 'playing', w: video.videoWidth, h: video.videoHeight });
  }
});
function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => undefined);
}
video.addEventListener('dblclick', () => {
  if (control !== 'on') toggleFull(); // while in control, a double-click goes to their screen
});
$('full').onclick = toggleFull;

// ── Sound: on by default; the button mutes it (only this window, their sound goes on) ──
function showSound() {
  $('snd').textContent = video.muted ? '🔇' : '🔊';
  $('snd').title = video.muted ? 'Sound is off: click to hear their computer' : 'Sound is on: click to mute';
}
$('snd').onclick = () => {
  video.muted = !video.muted;
  showSound();
};
video.tabIndex = 0;

window.share.on((m) => {
  if (m.type === 'answer' && pc) pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch((e) => ($('msg').textContent = 'Could not connect: ' + e.message));
  else if (m.type === 'ended') {
    setControl('off', '');
    pc?.close();
    video.srcObject = null;
    $('msg').textContent = 'Screen sharing ended.';
    $('tools').style.display = 'none';
  }
});
connect().catch((e) => ($('msg').textContent = 'Could not connect: ' + e.message));
