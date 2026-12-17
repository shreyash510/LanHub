// LanHub screen sharing: the sharer's window.
// 1. Pick a screen or window. 2. Answer each viewer's video link offer with that picture.
'use strict';
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let stream = null;
let what = '';
/** Viewer id → RTCPeerConnection */
const peers = new Map();
const names = new Map();
/** Viewer id → data channel (for remote control). */
const chans = new Map();
let isScreen = false;
/** Who is asking for control right now, and who has it. */
let asking = null;
let askTimer = null;
let controller = null;

function waitIce(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => {
      if (pc.iceGatheringState === 'complete') {
        pc.removeEventListener('icegatheringstatechange', done);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', done);
    setTimeout(resolve, 2500); // on a local network this is quick
  });
}

// ── Remote control: only after the sharer clicks Allow, and they can take it back at any time ──
function tell(id, m) {
  const ch = chans.get(id);
  if (ch && ch.readyState === 'open') ch.send(JSON.stringify(m));
}
function layout() {
  $('ask').classList.toggle('hidden', !asking);
  $('ctl').classList.toggle('hidden', !controller);
  window.share.barHeight(asking || controller ? 160 : 112);
}
function onAsk(from) {
  if (!isScreen) return tell(from, { t: 'control', on: false, why: 'window' });
  if (controller === from) return tell(from, { t: 'control', on: true });
  if (asking || controller) return tell(from, { t: 'control', on: false, why: 'busy' });
  asking = from;
  $('askText').textContent = (names.get(from) || 'Someone') + ' wants to control your screen.';
  layout();
  clearTimeout(askTimer);
  askTimer = setTimeout(() => answer(false), 30000); // no answer = no
}
function answer(yes) {
  clearTimeout(askTimer);
  const id = asking;
  asking = null;
  if (!id) return layout();
  if (yes && peers.has(id)) {
    controller = id;
    $('ctlText').textContent = '🖱 ' + (names.get(id) || 'Someone') + ' is controlling your screen. (Ctrl+Alt+Esc)';
    window.share.control(true);
  }
  tell(id, { t: 'control', on: !!yes && controller === id });
  layout();
}
function takeBack() {
  if (!controller) return;
  const id = controller;
  controller = null;
  window.share.control(false);
  tell(id, { t: 'control', on: false, why: 'back' });
  layout();
}
function onChannel(from, ch) {
  chans.set(from, ch);
  ch.onmessage = (e) => {
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ask') onAsk(from);
    else if (m.t === 'release') {
      if (controller === from) takeBack();
      else if (asking === from) answer(false);
    } else if (controller === from && stream) window.share.input(m);
  };
}
/** A viewer left: they lose control, and their question is dropped. */
function gone(id) {
  chans.delete(id);
  if (controller === id) takeBack();
  if (asking === id) answer(false);
}

function showWatchers() {
  const n = peers.size;
  const list = [...peers.keys()].map((id) => names.get(id) || 'someone');
  $('who').textContent = n ? 'Watching: ' + list.join(', ') : 'Nobody is watching yet.';
  window.share.send({ type: 'watchers', ids: [...peers.keys()] });
}

async function listSources() {
  const list = $('list');
  list.textContent = '';
  let sources = [];
  try {
    sources = await window.share.sources();
  } catch (e) {
    $('err').textContent = 'Could not list screens: ' + e.message;
    return;
  }
  sources.sort((a, b) => Number(b.screen) - Number(a.screen));
  for (const s of sources) {
    const d = document.createElement('div');
    d.className = 'src';
    d.tabIndex = 0;
    const img = document.createElement('img');
    if (s.thumb) img.src = s.thumb;
    const nm = document.createElement('div');
    nm.className = 'nm';
    nm.textContent = s.screen ? (s.name === 'Entire Screen' ? 'Whole screen' : s.name) : s.name;
    const kind = document.createElement('div');
    kind.className = 'kind';
    kind.textContent = s.screen ? 'Screen' : 'Window';
    d.append(img, nm, kind);
    d.onclick = () => start(s);
    d.onkeydown = (e) => { if (e.key === 'Enter') start(s); };
    list.appendChild(d);
  }
  if (params.get('auto') === '1') {
    const first = sources.find((s) => s.screen) || sources[0];
    if (first) start(first);
  }
}

/**
 * The sound of the whole computer, the same way as Streaming does it: Windows only gives it together with a
 * screen, so a small extra screen picture is asked for and dropped at once. Works whether a whole screen or
 * one window is shared. No sound (or not Windows): sharing goes on without it.
 */
async function computerSound() {
  try {
    const id = await window.share.screenId();
    if (!id) return null;
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'desktop' } },
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 320, maxHeight: 180, maxFrameRate: 1 } },
    });
    for (const t of s.getVideoTracks()) t.stop();
    const a = s.getAudioTracks()[0] || null;
    if (a) a.contentHint = 'music';
    return a;
  } catch {
    return null;
  }
}

async function start(s) {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: s.id, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 15 } },
    });
  } catch (e) {
    $('err').textContent = 'Could not share that: ' + e.message;
    return;
  }
  const track = stream.getVideoTracks()[0];
  if (track) {
    track.contentHint = 'detail'; // sharp text over smooth motion
    track.onended = stop; // the shared window was closed
  }
  const sound = await computerSound();
  if (sound) stream.addTrack(sound);
  isScreen = !!s.screen;
  window.share.chosen({ screen: isScreen, displayId: s.displayId });
  what = s.screen ? 'your screen' : s.name;
  $('what').textContent = 'Sharing ' + what + (sound ? ' with sound' : ' (no sound)');
  $('pick').classList.add('hidden');
  $('bar').classList.remove('hidden');
  window.share.compact();
  window.share.send({ type: 'started', title: s.screen ? 'Screen' : s.name });
}

async function onOffer(from, sdp, name) {
  if (!stream) return;
  peers.get(from)?.close();
  gone(from);
  const pc = new RTCPeerConnection({ iceServers: [] });
  peers.set(from, pc);
  pc.ondatachannel = (e) => onChannel(from, e.channel);
  names.set(from, name || names.get(from));
  for (const t of stream.getTracks()) pc.addTrack(t, stream);
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed', 'disconnected'].includes(pc.connectionState) && peers.get(from) === pc) {
      if (pc.connectionState !== 'disconnected') {
        peers.delete(from);
        gone(from);
        showWatchers();
      }
    }
  };
  await pc.setRemoteDescription({ type: 'offer', sdp });
  // Keep the picture sharp but not too heavy for the network; the sound like a sound room (good music quality).
  // (A viewer with an older LanHub asks for the picture only: the sound is then simply not sent to them.)
  for (const sender of pc.getSenders()) {
    if (!sender.track) continue;
    const p = sender.getParameters();
    p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
    if (sender.track.kind === 'audio') p.encodings[0].maxBitrate = 128_000;
    else {
      p.encodings[0].maxBitrate = 4_000_000;
      p.degradationPreference = 'maintain-resolution';
    }
    sender.setParameters(p).catch(() => undefined);
  }
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc);
  window.share.send({ type: 'answer', to: from, sdp: pc.localDescription.sdp });
  showWatchers();
}

function stop() {
  takeBack();
  if (asking) answer(false);
  for (const pc of peers.values()) pc.close();
  peers.clear();
  if (stream) for (const t of stream.getTracks()) t.stop();
  stream = null;
  window.share.send({ type: 'stopped' });
  window.close();
}

window.share.on((m) => {
  if (m.type === 'offer') onOffer(m.from, m.sdp, m.name).catch((e) => window.share.send({ type: 'log', text: 'offer failed: ' + e.message }));
  else if (m.type === 'bye') {
    peers.get(m.from)?.close();
    peers.delete(m.from);
    gone(m.from);
    showWatchers();
  } else if (m.type === 'stop') stop();
  else if (m.type === 'takeBack') takeBack();
});
$('cancel').onclick = () => window.close();
$('stop').onclick = stop;
$('allow').onclick = () => answer(true);
$('deny').onclick = () => answer(false);
$('takeBack').onclick = takeBack;
listSources();
