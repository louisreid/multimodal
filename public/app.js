(function () {
  const video = document.getElementById('video');
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const overlayCtx = overlay.getContext('2d');
  const cameraWrap = document.getElementById('cameraWrap');
  const describeBtn = document.getElementById('describeBtn');
  const safetyBtn = document.getElementById('safetyBtn');
  const autoCheck = document.getElementById('autoCheck');
  const intervalInput = document.getElementById('interval');
  const descriptionEl = document.getElementById('description');
  const safetySection = document.getElementById('safetySection');
  const safetyRiskBadge = document.getElementById('safetyRiskBadge');
  const safetySummary = document.getElementById('safetySummary');
  const safetyIncidents = document.getElementById('safetyIncidents');
  const safetyRisks = document.getElementById('safetyRisks');

  const MAX_SIZE = 768;
  const JPEG_QUALITY = 0.8;

  let stream = null;
  let autoTimer = null;
  let lastCaptureWidth = 0;
  let lastCaptureHeight = 0;

  function setDescription(text, isError) {
    descriptionEl.textContent = text || '';
    descriptionEl.classList.toggle('empty', !text);
    descriptionEl.classList.remove('loading', 'error');
    if (isError) descriptionEl.classList.add('error');
  }

  function setLoading(loading) {
    descriptionEl.classList.toggle('loading', loading);
    describeBtn.disabled = loading;
  }

  function captureFrame() {
    if (!stream || !video.videoWidth) return null;
    const w = video.videoWidth;
    const h = video.videoHeight;
    let drawW = w;
    let drawH = h;
    if (Math.max(w, h) > MAX_SIZE) {
      if (w >= h) {
        drawW = MAX_SIZE;
        drawH = Math.round((h * MAX_SIZE) / w);
      } else {
        drawH = MAX_SIZE;
        drawW = Math.round((w * MAX_SIZE) / h);
      }
    }
    canvas.width = drawW;
    canvas.height = drawH;
    lastCaptureWidth = drawW;
    lastCaptureHeight = drawH;
    ctx.drawImage(video, 0, 0, drawW, drawH);
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  }

  function setSafetyLoading(loading) {
    safetyBtn.disabled = loading;
  }

  function clearOverlay() {
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  }

  function drawBboxes(data) {
    if (!overlay.parentElement) return;
    const rect = overlay.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w;
      overlay.height = h;
    }
    clearOverlay();
    function normToPx(bbox) {
      if (!Array.isArray(bbox) || bbox.length !== 4) return null;
      const [ymin, xmin, ymax, xmax] = bbox.map((n) => Number(n) / 1000);
      return {
        x: xmin * w,
        y: ymin * h,
        w: (xmax - xmin) * w,
        h: (ymax - ymin) * h,
      };
    }
    data.incidents.forEach((item) => {
      const r = normToPx(item.bbox);
      if (r) {
        overlayCtx.strokeStyle = '#dc2626';
        overlayCtx.lineWidth = 2;
        overlayCtx.strokeRect(r.x, r.y, r.w, r.h);
      }
    });
    data.risks.forEach((item) => {
      const r = normToPx(item.bbox);
      if (r) {
        overlayCtx.strokeStyle = '#ea580c';
        overlayCtx.lineWidth = 2;
        overlayCtx.strokeRect(r.x, r.y, r.w, r.h);
      }
    });
  }

  function setSafetyAlert(overallRisk) {
    cameraWrap.classList.remove('alert-high', 'alert-incident');
    if (overallRisk === 'high') {
      cameraWrap.classList.add('alert-high');
      playAlertSound();
    }
    if (overallRisk === 'incident') {
      cameraWrap.classList.add('alert-incident');
      playAlertSound();
    }
  }

  function playAlertSound() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 600;
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.2);
    } catch (_) {}
  }

  function renderSafetyResults(data) {
    safetySection.classList.remove('hidden');
    safetyRiskBadge.textContent = data.overallRisk || 'clear';
    safetyRiskBadge.className = 'risk-badge ' + (data.overallRisk || 'clear');
    safetySummary.textContent = data.summary || '';
    safetyIncidents.innerHTML = '';
    safetyRisks.innerHTML = '';
    if (data.incidents && data.incidents.length) {
      safetyIncidents.innerHTML = '<h4>Incidents</h4><ul></ul>';
      const ul = safetyIncidents.querySelector('ul');
      data.incidents.forEach((i) => {
        const li = document.createElement('li');
        li.textContent = i.description;
        if (i.location) {
          const loc = document.createElement('span');
          loc.className = 'location';
          loc.textContent = ' (' + i.location + ')';
          li.appendChild(loc);
        }
        ul.appendChild(li);
      });
    }
    if (data.risks && data.risks.length) {
      safetyRisks.innerHTML = '<h4>Potential risks</h4><ul></ul>';
      const ul = safetyRisks.querySelector('ul');
      data.risks.forEach((r) => {
        const li = document.createElement('li');
        li.textContent = (r.type ? r.type + ': ' : '') + r.description;
        if (r.location) {
          const loc = document.createElement('span');
          loc.className = 'location';
          loc.textContent = ' (' + r.location + ')';
          li.appendChild(loc);
        }
        ul.appendChild(li);
      });
    }
    drawBboxes(data);
    setSafetyAlert(data.overallRisk);
  }

  async function analyzeSafety() {
    const dataUrl = captureFrame();
    if (!dataUrl) {
      setDescription('No camera frame. Allow access and try again.', true);
      return;
    }

    setSafetyLoading(true);
    safetySection.classList.add('hidden');
    clearOverlay();
    cameraWrap.classList.remove('alert-high', 'alert-incident');

    try {
      const res = await fetch('/api/analyze-safety', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: dataUrl }),
      });

      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(body.error || res.statusText);
      }

      renderSafetyResults(body);
    } catch (e) {
      setDescription(e.message || 'Safety analysis failed.', true);
    } finally {
      setSafetyLoading(false);
    }
  }

  async function describe() {
    const dataUrl = captureFrame();
    if (!dataUrl) {
      setDescription('No camera frame. Allow access and try again.', true);
      return;
    }

    setLoading(true);
    setDescription('');

    try {
      const res = await fetch('/api/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: dataUrl }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        const e = new Error(err.error || res.statusText);
        e.status = res.status;
        e.retryAfterSeconds = err.retryAfterSeconds;
        throw e;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let full = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        full += chunk;
        setDescription(full);
      }

      if (!full) setDescription('No description returned.');
    } catch (e) {
      const isRateLimit = e.status === 429;
      let msg = e.message || 'Request failed';
      if (isRateLimit && e.retryAfterSeconds) {
        msg += ` You can tap Describe again in ${e.retryAfterSeconds} s, or use Auto with at least 15 s interval to stay within the free tier (5 requests/min).`;
      } else if (isRateLimit) {
        msg += ' Use Auto with at least 15 s between requests to stay within the free tier (5 requests/min).';
      }
      setDescription(msg, true);
      if (isRateLimit && autoCheck.checked) {
        autoCheck.checked = false;
        stopAuto();
      }
    } finally {
      setLoading(false);
    }
  }

  const MIN_AUTO_INTERVAL = 15; // Free tier: 5 requests/min

  function startAuto() {
    if (autoTimer) clearInterval(autoTimer);
    let sec = parseInt(intervalInput.value, 10) || MIN_AUTO_INTERVAL;
    if (sec < MIN_AUTO_INTERVAL) {
      sec = MIN_AUTO_INTERVAL;
      intervalInput.value = sec;
    }
    autoTimer = setInterval(describe, sec * 1000);
  }

  function stopAuto() {
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
    }
  }

  autoCheck.addEventListener('change', function () {
    if (this.checked) startAuto();
    else stopAuto();
  });

  intervalInput.addEventListener('change', function () {
    let v = parseInt(this.value, 10);
    if (v < MIN_AUTO_INTERVAL || isNaN(v)) {
      this.value = MIN_AUTO_INTERVAL;
    } else if (v > 60) {
      this.value = 60;
    }
    if (autoCheck.checked) {
      stopAuto();
      startAuto();
    }
  });

  describeBtn.addEventListener('click', describe);
  safetyBtn.addEventListener('click', analyzeSafety);

  async function initCamera() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true });
      video.srcObject = stream;
    } catch (e) {
      setDescription('Camera access denied: ' + (e.message || 'Unknown error'), true);
    }
  }

  initCamera();
})();
