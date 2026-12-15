// LAN Chess screen sharing: a viewer's window. Asks the sharer for the picture and shows it.
'use strict';
const $ = (id) => document.getElementById(id);
const video = $('v');
let pc = null;
let playing = false;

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
  pc.ontrack = (e) => {
    video.srcObject = e.streams[0] || new MediaStream([e.track]);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') $('msg').textContent = 'The connection was lost.';
  };
  await pc.setLocalDescription(await pc.createOffer());
  await waitIce(pc);
  window.share.send({ type: 'offer', sdp: pc.localDescription.sdp });
}

video.addEventListener('playing', () => {
  $('msg').textContent = '';
  if (!playing) {
    playing = true;
    window.share.send({ type: 'playing', w: video.videoWidth, h: video.videoHeight });
  }
});
video.addEventListener('dblclick', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => undefined);
});

window.share.on((m) => {
  if (m.type === 'answer' && pc) pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch((e) => ($('msg').textContent = 'Could not connect: ' + e.message));
  else if (m.type === 'ended') {
    pc?.close();
    video.srcObject = null;
    $('msg').textContent = 'Screen sharing ended.';
  }
});
connect().catch((e) => ($('msg').textContent = 'Could not connect: ' + e.message));
