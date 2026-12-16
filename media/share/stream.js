// LAN Chess Streaming: the room owner's hidden window.
// Takes the sound of the whole computer (no picture) and answers each listener's offer with it.
// The sound goes straight from here to each listener (WebRTC, on the local network).
'use strict';
const MAX_LISTENERS = 20;
let stream = null;
/** Listener id → RTCPeerConnection */
const peers = new Map();

const send = (m) => window.share.send(m);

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
    setTimeout(resolve, 2500);
  });
}

function showListeners() {
  send({ type: 'listeners', ids: [...peers.keys()] });
}

async function start() {
  try {
    const id = await window.share.screenId();
    // Windows only gives the computer's sound together with a screen. The picture is dropped right away.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'desktop' } },
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 320, maxHeight: 180, maxFrameRate: 1 } },
    });
  } catch (e) {
    send({ type: 'failed', text: 'could not take the computer sound (' + e.message + ')' });
    return;
  }
  for (const t of stream.getVideoTracks()) {
    t.stop();
    stream.removeTrack(t);
  }
  const track = stream.getAudioTracks()[0];
  if (!track) {
    send({ type: 'failed', text: 'this computer gave no sound to share' });
    return;
  }
  track.contentHint = 'music';
  track.onended = stop;
  send({ type: 'started' });
}

async function onOffer(from, sdp) {
  if (!stream) return send({ type: 'refuse', to: from });
  peers.get(from)?.close();
  peers.delete(from);
  if (peers.size >= MAX_LISTENERS) return send({ type: 'refuse', to: from, why: 'full' });
  const pc = new RTCPeerConnection({ iceServers: [] });
  peers.set(from, pc);
  for (const t of stream.getAudioTracks()) pc.addTrack(t, stream);
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState) && peers.get(from) === pc) {
      peers.delete(from);
      showListeners();
    }
  };
  await pc.setRemoteDescription({ type: 'offer', sdp });
  // Music: good sound, still light for the network (about 0.2 Mbit/s per listener).
  for (const sender of pc.getSenders()) {
    const p = sender.getParameters();
    p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
    p.encodings[0].maxBitrate = 192_000;
    sender.setParameters(p).catch(() => undefined);
  }
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc);
  send({ type: 'answer', to: from, sdp: pc.localDescription.sdp });
  showListeners();
}

function stop() {
  for (const pc of peers.values()) pc.close();
  peers.clear();
  if (stream) for (const t of stream.getTracks()) t.stop();
  stream = null;
  send({ type: 'stopped' });
  window.close();
}

window.share.on((m) => {
  if (m.type === 'offer') onOffer(String(m.from), String(m.sdp)).catch((e) => send({ type: 'log', text: 'offer failed: ' + e.message }));
  else if (m.type === 'bye') {
    peers.get(m.from)?.close();
    if (peers.delete(m.from)) showListeners();
  } else if (m.type === 'stop') stop();
});
start();
