// Play the bundled default opener through Chromium's media pipeline.
export function playOpeningMovie(win, source, callbacks) {
  const doc = win.document;
  const video = doc.createElement('video');
  const mime = source.slice(5, source.indexOf(';'));
  if (!video.canPlayType(mime)) return null;
  const shell = doc.createElement('div');
  const skip = doc.createElement('button');
  let stopped = false,
    playing = false,
    pausedByUser = false,
    started = false,
    revealed = false;
  let raf = 0,
    previous = 0,
    stableSince = 0,
    activeSince = 0,
    playPending = false;
  let lastPresented = null,
    videoFramesCallback = 0;
  let mediaReady = false,
    hasPresented = false,
    lastTime = 0,
    advancedAt = 0;
  let lastLongFrameEnd = 0;
  let shellReady = false,
    nextShellCheck = 0;
  const localOrigin = win.performance.timeOrigin;
  const host = win.parent;
  const hostOrigin = host.performance.timeOrigin;
  let longFrameObserver;
  const prepareTimeout = win.setTimeout(() => fail(), 5000);

  // Observe only timing data from the host renderer. A blocked callback can
  // cover several composited video frames without meaning the picture froze.
  if (host.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame')) {
    longFrameObserver = new host.PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        lastLongFrameEnd = Math.max(
          lastLongFrameEnd,
          hostOrigin + entry.startTime + entry.duration,
        );
      }
    });
    longFrameObserver.observe({ type: 'long-animation-frame', buffered: true });
  }

  Object.assign(shell.style, { position: 'fixed', inset: '0', background: '#08060d', zIndex: '6' });
  Object.assign(video.style, {
    display: 'block',
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    pointerEvents: 'none',
  });
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = 'auto';
  skip.type = 'button';
  skip.className = 'skip';
  skip.textContent = '跳过 / ESC';
  skip.style.opacity = '.65';
  skip.setAttribute('aria-label', '跳过启动动画');
  shell.append(video, skip);
  doc.body.appendChild(shell);

  function quality() {
    const record = video.getVideoPlaybackQuality?.();
    return {
      mode: 'video',
      mime,
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
      presentedFrames: lastPresented?.presentedFrames ?? null,
      totalFrames: record?.totalVideoFrames ?? null,
      droppedFrames: record?.droppedVideoFrames ?? null,
    };
  }
  function scheduleFrame() {
    if (!video.requestVideoFrameCallback) return;
    videoFramesCallback = video.requestVideoFrameCallback((_now, meta) => {
      if (stopped) return;
      hasPresented = true;
      lastPresented = meta;
      scheduleFrame();
    });
  }
  function dispose() {
    if (stopped) return;
    stopped = true;
    win.clearTimeout(prepareTimeout);
    win.cancelAnimationFrame(raf);
    longFrameObserver?.disconnect();
    if (videoFramesCallback) video.cancelVideoFrameCallback?.(videoFramesCallback);
    win.removeEventListener('keydown', keyboard, true);
    doc.removeEventListener('visibilitychange', visibility);
    video.pause();
    video.removeAttribute('src');
    video.load();
    shell.remove();
  }
  function fail() {
    if (!stopped) {
      dispose();
      callbacks.fallback();
    }
  }
  function finish(skipped) {
    if (stopped) return;
    const playback = quality();
    dispose();
    callbacks.finish(skipped, playback);
  }
  function pause() {
    if (!playing && !playPending) return;
    playing = false;
    previous = 0;
    stableSince = 0;
    lastPresented = null;
    advancedAt = 0;
    video.pause();
  }
  function visibility() {
    if (doc.hidden) pause();
  }
  function keyboard(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(true);
      return;
    }
    if (event.code === 'Space' && event.target !== skip) {
      event.preventDefault();
      pausedByUser = !pausedByUser;
      if (pausedByUser) pause();
    }
    if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === 'KeyB') {
      event.preventDefault();
      callbacks.settings();
    }
  }
  function tick(now) {
    if (stopped) return;
    if (!pausedByUser && callbacks.active()) {
      if (mediaReady) activeSince ||= now;
      if (!previous || now - previous > 38) stableSince = now;
      previous = now;
      if (!started && !shellReady && now >= nextShellCheck) {
        shellReady = callbacks.hostReady?.() !== false;
        nextShellCheck = now + 150;
      }
      const wait = activeSince ? now - activeSince : 0;
      const quiet =
        shellReady && now - stableSince >= 640 && localOrigin + now - lastLongFrameEnd >= 640;
      if (mediaReady && !playing && !playPending && (started || quiet || wait >= 5200)) {
        playPending = true;
        video
          .play()
          .then(() => {
            playPending = false;
            if (stopped) return;
            if (video.paused) return;
            started = true;
            playing = true;
          })
          .catch((error) => {
            playPending = false;
            if (!stopped && error.name !== 'AbortError') fail();
          });
      }
      if (mediaReady && !started && wait > 8500) {
        fail();
        return;
      }
      if (playing) {
        if (video.currentTime > lastTime || !advancedAt) {
          lastTime = video.currentTime;
          advancedAt = now;
        }
        if (now - advancedAt > 2500 && !video.ended) {
          fail();
          return;
        }
      }
    } else {
      pause();
      previous = 0;
      activeSince = 0;
    }
    const remaining = video.duration - video.currentTime;
    if (started && remaining < 0.9) {
      if (!revealed) {
        revealed = true;
        callbacks.reveal();
      }
      shell.style.opacity = String(Math.max(0, (remaining - 0.15) / 0.75));
    }
    raf = win.requestAnimationFrame(tick);
  }

  video.addEventListener('error', fail, { once: true });
  video.addEventListener(
    'loadeddata',
    () => {
      if (stopped) return;
      if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration > 30) {
        fail();
        return;
      }
      win.clearTimeout(prepareTimeout);
      // The fully covered window can paint its still wallpaper before we look
      // for a quiet interval. The expensive animated layer waits until the clip ends.
      callbacks.prepare?.();
      mediaReady = true;
      callbacks.ready();
    },
    { once: true },
  );
  video.addEventListener('ended', () => finish(false), { once: true });
  video.addEventListener('stalled', () => {
    if (!mediaReady || !started) return;
    const t = video.currentTime;
    win.setTimeout(() => {
      if (
        !stopped &&
        !pausedByUser &&
        callbacks.active() &&
        !video.paused &&
        video.currentTime === t
      )
        fail();
    }, 2000);
  });
  skip.addEventListener('click', () => finish(true));
  win.addEventListener('keydown', keyboard, true);
  doc.addEventListener('visibilitychange', visibility);
  video.src = source;
  scheduleFrame();
  raf = win.requestAnimationFrame(tick);
  return { dispose, elapsed: () => (hasPresented || started ? video.currentTime : 0), quality };
}
