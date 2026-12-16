// LAN Chess Streaming: a listener's hidden window. Asks the room owner for the sound and plays it.
'use strict';
const audio = document.getElementById('a');
const params = new URLSearchParams(location.search);
let pc = null;
let sound = false;

const send = (m) => window.share.send(m);
const setVolume = (v) => {
  const n = Number(v);
  if (Number.isFinite(n)) audio.volume = Math.max(0, Math.min(100, n)) / 100;
};
setVolume(params.get('title') ?? 80);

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

/** Ask for stereo, music-quality sound (the default is mono, made for voices). */
function stereo(sdp) {
  return sdp.replace(/a=fmtp:(\d+) ([^\r\n]*)/g, (line, pt, params) => {
    if (!new RegExp('a=rtpmap:' + pt + ' opus/', 'i').test(sdp) || /stereo=1/.test(params)) return line;
    return 'a=fmtp:' + pt + ' ' + params + ';stereo=1;sprop-stereo=1;maxaveragebitrate=192000';
  });
}

/** Is any sound coming? Told to the extension when it changes ("Listening" or "no sound right now"). */
function watchLevel(ms) {
  try {
    const ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    ctx.createMediaStreamSource(ms).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let quietFor = 0;
    setInterval(() => {
      an.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      quietFor = peak > 2 ? 0 : quietFor + 1;
      const now = quietFor < 3; // quiet for 3 seconds = no sound
      if (now !== sound) {
        sound = now;
        send({ type: 'level', on: sound });
      }
    }, 1000);
  } catch {
    // no meter; the sound still plays
  }
}

async function connect() {
  pc = new RTCPeerConnection({ iceServers: [] });
  pc.addTransceiver('audio', { direction: 'recvonly' });
  pc.ontrack = (e) => {
    const ms = e.streams[0] || new MediaStream([e.track]);
    audio.srcObject = ms;
    audio.play().catch(() => undefined);
    watchLevel(ms);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') send({ type: 'connected' });
    else if (pc.connectionState === 'failed') send({ type: 'lost' });
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription({ type: 'offer', sdp: stereo(offer.sdp) });
  await waitIce(pc);
  send({ type: 'offer', sdp: stereo(pc.localDescription.sdp) });
}

audio.addEventListener('playing', () => send({ type: 'playing' }));

window.share.on((m) => {
  if (m.type === 'answer' && pc) pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch((e) => send({ type: 'lost', text: e.message }));
  else if (m.type === 'volume') setVolume(m.v);
  else if (m.type === 'ended') {
    pc?.close();
    audio.srcObject = null;
    window.close();
  }
});
connect().catch((e) => send({ type: 'lost', text: e.message }));
