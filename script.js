const MODEL_URL = 'https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@0.22.2/weights';

const EMOJI = {
  neutral: '😐',
  happy: '😄',
  sad: '😢',
  angry: '😠',
  fearful: '😨',
  disgusted: '🤢',
  surprised: '😲'
};
const EXPRESSIONS = Object.keys(EMOJI);

// DOM references
const frame = document.getElementById('frame');
const video = document.getElementById('video');
const canvas = document.getElementById('overlay');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const snapBtn = document.getElementById('snapBtn');
const showLandmarks = document.getElementById('showLandmarks');
const emojiEl = document.getElementById('emoji');
const labelEl = document.getElementById('label');
const confEl = document.getElementById('confidence');
const barsEl = document.getElementById('bars');
const faceCountEl = document.getElementById('faceCount');
const fpsEl = document.getElementById('fps');

// State
let stream = null;
let running = false;
let modelsLoaded = false;
let lastTop = null;
let frames = 0;
let lastFpsTime = performance.now();

// Build one bar per expression
const barRefs = {};
EXPRESSIONS.forEach(name => {
  const row = document.createElement('div');
  row.className = 'bar-row';
  row.innerHTML = `
    <span class="name">${name}</span>
    <div class="track"><div class="fill"></div></div>
    <span class="pct">0%</span>`;
  barsEl.appendChild(row);
  barRefs[name] = {
    row,
    fill: row.querySelector('.fill'),
    pct: row.querySelector('.pct')
  };
});

async function loadModels() {
  statusEl.textContent = 'Loading AI models…';
  statusEl.classList.remove('hidden');
  await Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
    faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
    faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL)
  ]);
  modelsLoaded = true;
}

async function startCamera() {
  startBtn.disabled = true;
  try {
    if (!modelsLoaded) await loadModels();

    statusEl.textContent = 'Requesting camera…';
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false
    });
    video.srcObject = stream;
    await video.play();

    await new Promise(resolve => {
      if (video.videoWidth) return resolve();
      video.onloadedmetadata = () => resolve();
    });

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    running = true;
    frame.classList.add('scanning');
    statusEl.classList.add('hidden');
    stopBtn.disabled = false;
    snapBtn.disabled = false;
    detectLoop();
  } catch (err) {
    console.error(err);
    statusEl.classList.remove('hidden');
    statusEl.textContent = err.name === 'NotAllowedError'
      ? 'Camera permission denied'
      : 'Could not start: ' + err.message;
    startBtn.disabled = false;
  }
}

function stopCamera() {
  running = false;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
  video.srcObject = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  frame.classList.remove('scanning');
  statusEl.classList.remove('hidden');
  statusEl.textContent = 'Camera stopped';
  startBtn.disabled = false;
  stopBtn.disabled = true;
  snapBtn.disabled = true;
  resetPanel();
}

function resetPanel() {
  emojiEl.textContent = '🙂';
  labelEl.textContent = 'Waiting…';
  confEl.textContent = 'No face detected';
  faceCountEl.textContent = '0';
  EXPRESSIONS.forEach(n => updateBar(n, 0, false));
  lastTop = null;
}

function updateBar(name, value, isTop) {
  const r = barRefs[name];
  r.fill.style.width = (value * 100).toFixed(1) + '%';
  r.pct.textContent = Math.round(value * 100) + '%';
  r.row.classList.toggle('top', isTop);
}

function drawOverlay(detections) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const displaySize = { width: canvas.width, height: canvas.height };
  const resized = faceapi.resizeResults(detections, displaySize);

  resized.forEach(det => {
    const box = det.detection.box;

    // Bounding box
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2;
    ctx.strokeRect(box.x, box.y, box.width, box.height);

    // Corner accents for a "scanner" look
    const c = Math.min(box.width, box.height) * 0.2;
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#a78bfa';
    [
      [box.x, box.y, c, 0, 0, c],
      [box.x + box.width, box.y, -c, 0, 0, c],
      [box.x, box.y + box.height, c, 0, 0, -c],
      [box.x + box.width, box.y + box.height, -c, 0, 0, -c]
    ].forEach(([x, y, dx1, dy1, dx2, dy2]) => {
      ctx.beginPath();
      ctx.moveTo(x + dx1, y + dy1);
      ctx.lineTo(x, y);
      ctx.lineTo(x + dx2, y + dy2);
      ctx.stroke();
    });

    // Landmarks
    if (showLandmarks.checked) {
      ctx.fillStyle = 'rgba(34, 211, 238, 0.9)';
      det.landmarks.positions.forEach(p => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Expression label above the box
    const top = topExpression(det.expressions);
    const text = `${top.name} ${Math.round(top.value * 100)}%`;
    ctx.font = '600 16px system-ui, sans-serif';
    const tw = ctx.measureText(text).width + 16;
    const ty = Math.max(0, box.y - 28);
    ctx.fillStyle = 'rgba(11, 15, 23, 0.85)';
    ctx.fillRect(box.x, ty, tw, 24);
    ctx.fillStyle = '#e6edf7';
    ctx.fillText(`${EMOJI[top.name]} ${text}`, box.x + 8, ty + 17);
  });
}

function topExpression(expressions) {
  let best = { name: 'neutral', value: 0 };
  for (const name of EXPRESSIONS) {
    const value = expressions[name];
    if (value > best.value) best = { name, value };
  }
  return best;
}

function updatePanel(detections) {
  faceCountEl.textContent = detections.length;

  if (!detections.length) {
    labelEl.textContent = 'No face detected';
    confEl.textContent = 'Look at the camera';
    EXPRESSIONS.forEach(n => updateBar(n, 0, false));
    lastTop = null;
    return;
  }

  // Use the largest face for the panel
  const main = detections.reduce((a, b) =>
    a.detection.box.area > b.detection.box.area ? a : b
  );
  const top = topExpression(main.expressions);

  if (top.name !== lastTop) {
    emojiEl.classList.add('pop');
    setTimeout(() => emojiEl.classList.remove('pop'), 200);
    lastTop = top.name;
  }

  emojiEl.textContent = EMOJI[top.name];
  labelEl.textContent = top.name.charAt(0).toUpperCase() + top.name.slice(1);
  confEl.textContent = `Confidence ${Math.round(top.value * 100)}%`;

  EXPRESSIONS.forEach(n => updateBar(n, main.expressions[n], n === top.name));
}

function updateFps() {
  frames++;
  const now = performance.now();
  if (now - lastFpsTime >= 1000) {
    fpsEl.textContent = Math.round((frames * 1000) / (now - lastFpsTime));
    frames = 0;
    lastFpsTime = now;
  }
}

async function detectLoop() {
  if (!running) return;
  try {
    const options = new faceapi.TinyFaceDetectorOptions({
      inputSize: 320,
      scoreThreshold: 0.5
    });
    const detections = await faceapi
      .detectAllFaces(video, options)
      .withFaceLandmarks()
      .withFaceExpressions();

    drawOverlay(detections);
    updatePanel(detections);
    updateFps();
  } catch (err) {
    console.error('Detection error:', err);
  }
  if (running) requestAnimationFrame(detectLoop);
}

function takeSnapshot() {
  const shot = document.createElement('canvas');
  shot.width = video.videoWidth;
  shot.height = video.videoHeight;
  const sctx = shot.getContext('2d');
  sctx.drawImage(video, 0, 0, shot.width, shot.height);
  sctx.drawImage(canvas, 0, 0, shot.width, shot.height);
  shot.toBlob(blob => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `expression-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
}

startBtn.addEventListener('click', startCamera);
stopBtn.addEventListener('click', stopCamera);
snapBtn.addEventListener('click', takeSnapshot);
