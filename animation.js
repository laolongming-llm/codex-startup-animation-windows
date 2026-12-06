(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const duration = 14000;
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = motionPreference.matches;
  const embedded = window.parent !== window && Boolean(window.AEMEATH_EXTERNAL);
  const assets = window.AEMEATH_ASSETS || {
    artwork: 'assets/artwork.jpg',
    avatar: 'assets/avatar.jpg',
  };
  if (embedded) document.body.classList.add('embedded');
  const root = $('.window'),
    art = $('.artwork'),
    scene = $('.scene');
  const hud = $('.hud'),
    intro = $('.intro'),
    sweep = $('.light-sweep');
  const slider = $('#timeline'),
    pause = $('#pause'),
    subtitle = $('.subtitle');
  const identity = $('.identity'),
    avatarImage = $('.avatar');
  const bootTitle = $('.boot-title'),
    bootCaption = $('.boot-caption');
  const flash = $('.transition-flash'),
    shutterLine = $('.shutter-line'),
    shade = $('.shade');
  const syncFill = $('.sync-fill'),
    syncPhase = $('.sync-phase'),
    ratio = $('#ratio'),
    timecode = $('#timecode'),
    elapsedLabel = $('#elapsed');
  const particlesLayer = $('.particles');
  slider.max = String(duration / 1000);
  let playing = false,
    elapsed = 0,
    origin = 0,
    frame = 0,
    lastUI = -Infinity;
  let lastVisibleFrame = null;
  let completed = false,
    hiddenPause = false,
    loaded = false,
    revealed = false;
  const clamp = (n) => Math.max(0, Math.min(1, n));
  const smooth = (n) => {
    const t = clamp(n);
    return t * t * (3 - 2 * t);
  };
  const send = (action, details = {}) => {
    if (embedded) window.AEMEATH_SEND({ type: 'aemeath-boot', action, ...details });
  };
  const particles = Array.from({ length: reduced ? 0 : 14 }, (_, i) => {
    const node = document.createElement('i');
    node.className = 'particle';
    const size = i % 4 === 0 ? 3 : 1.5;
    Object.assign(node.style, {
      width: `${size}px`,
      height: `${size}px`,
      left: `${(i * 37 + 7) % 100}%`,
      top: `${(i * 23 + 17) % 100}%`,
    });
    particlesLayer.appendChild(node);
    return node;
  });
  const milestones = [
    [0, 0],
    [0.12, 0.06],
    [0.35, 0.41],
    [0.56, 0.76],
    [0.66, 0.924],
    [0.72, 0.97],
    [0.77, 1],
    [1, 1],
  ];
  function progress(t) {
    const p = t / duration;
    for (let i = 1; i < milestones.length; i++) {
      if (p <= milestones[i][0]) {
        const [a, x] = milestones[i - 1],
          [b, y] = milestones[i];
        return x + (y - x) * smooth((p - a) / (b - a));
      }
    }
    return 1;
  }
  // Split the selected image's own contours once; no particles are allocated per frame.
  const canvas = $('.line-art'),
    ctx = canvas.getContext('2d');
  let contourPath;
  function preparePaths(raw) {
    contourPath = new Path2D();
    return raw.map((points) => {
      let total = 0;
      for (let i = 1; i < points.length; i++)
        total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      points.forEach((point, i) =>
        i ? contourPath.lineTo(...point) : contourPath.moveTo(...point),
      );
      return { points, total };
    });
  }
  function prepareFragments(paths) {
    const result = [],
      span = Math.max(18, paths.reduce((sum, path) => sum + path.total, 0) / 1400);
    const noise = (n) => {
      const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    function add(points) {
      if (points.length < 2) return;
      const first = points[0],
        last = points[points.length - 1],
        x = (first[0] + last[0]) / 2,
        y = (first[1] + last[1]) / 2;
      const seed = result.length + 1;
      result.push({
        x,
        y,
        points: points.map((point) => [point[0] - x, point[1] - y]),
        sx: (x + (noise(seed) - 0.5) * 440 + 1536) % 1536,
        sy: (y + (noise(seed + 271) - 0.5) * 300 + 1024) % 1024,
        angle: (noise(seed + 563) - 0.5) * Math.PI * 2,
        seed: noise(seed + 811) * Math.PI * 2,
      });
    }
    for (const path of paths) {
      if (path.points.length < 2) continue;
      let chunk = [path.points[0]],
        used = 0;
      for (let i = 1; i < path.points.length; i++) {
        let a = path.points[i - 1];
        const b = path.points[i];
        let length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        while (length > 0 && used + length >= span) {
          const ratio = (span - used) / length,
            cut = [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
          chunk.push(cut);
          add(chunk);
          chunk = [cut];
          a = cut;
          used = 0;
          length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        }
        if (length > 0) {
          chunk.push(b);
          used += length;
        }
      }
      add(chunk);
    }
    return result;
  }
  let fragments = [];
  let lastTrace = -1;
  function trace(p, drift = 0, spread = 1) {
    const stamp = p === 1 ? 1 : p + drift * 0.00001;
    if (stamp === lastTrace) return;
    lastTrace = stamp;
    ctx.clearRect(0, 0, 1536, 1024);
    ctx.strokeStyle = '#b5ddf5';
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (p === 1) {
      ctx.globalAlpha = 1;
      ctx.stroke(contourPath);
    } else {
      if (spread > 0.04) {
        ctx.globalAlpha = 0.82 * smooth((spread - 0.04) / 0.36);
        ctx.beginPath();
        // Arrival time follows target X, so the left edge resolves before the face and right edge.
        const front = p * 1.5 - 0.25;
        for (const fragment of fragments) {
          const arrival = smooth((front - fragment.x / 1536 + 0.16) / 0.32),
            loose = 1 - arrival;
          const angle = fragment.angle * loose,
            cs = Math.cos(angle),
            sn = Math.sin(angle);
          const x =
            fragment.sx * loose +
            fragment.x * arrival +
            Math.sin(drift * 0.8 + fragment.seed) * 7 * loose * spread;
          const y =
            fragment.sy * loose +
            fragment.y * arrival +
            Math.cos(drift * 0.6 + fragment.seed) * 7 * loose * spread;
          const size = 0.16 + 0.84 * arrival,
            cosine = cs * size,
            sine = sn * size;
          const points = fragment.points;
          ctx.moveTo(
            x + points[0][0] * cosine - points[0][1] * sine,
            y + points[0][0] * sine + points[0][1] * cosine,
          );
          for (let i = 1; i < points.length; i++) {
            const [px, py] = points[i];
            ctx.lineTo(x + px * cosine - py * sine, y + px * sine + py * cosine);
          }
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    canvas.dataset.progress = p.toFixed(3);
    canvas.dataset.fragments = String(fragments.length);
  }
  function render(t) {
    const s = t / 1000,
      p = progress(t),
      color = smooth((s - 7.18) / 0.24),
      collapse = smooth((s - 13) / 0.3),
      pinch = smooth((s - 13.65) / 0.35);
    const dissolve = smooth((s - 4.18) / 0.56);
    const closing = s >= 13;
    root.classList.toggle('closing', closing);
    document.body.classList.toggle('closing', closing);
    scene.style.opacity = collapse >= 1 ? '0' : '1';
    scene.style.transform = `scaleY(${Math.max(0.001, 1 - collapse)})`;
    const shutterGlow = collapse * 0.55;
    const colorFlash = reduced
      ? 0
      : smooth((s - 7.18) / 0.035) * (1 - smooth((s - 7.22) / 0.2)) * 0.8;
    flash.style.opacity = String(closing ? shutterGlow : colorFlash);
    shutterLine.style.opacity = String(
      smooth((s - 13.15) / 0.15) * (1 - smooth((s - 13.96) / 0.04)),
    );
    shutterLine.style.transform = `scaleX(${1 - pinch})`;
    if (closing && !revealed) {
      revealed = true;
      send('reveal');
    }

    intro.style.opacity = String(1 - smooth((s - 3.98) / 0.78));
    if (s < 4.76) {
      const appear = smooth((s - 0.06) / 0.95);
      identity.style.opacity = String(appear);
      avatarImage.style.transform = reduced ? 'none' : `scale(${1.017 - 0.017 * smooth(s / 3.9)})`;
      const textOut = 1 - smooth((s - 3.77) / 0.55);
      bootTitle.style.opacity = String(smooth((s - 0.52) / 0.68) * textOut);
      bootCaption.style.opacity = String(smooth((s - 0.85) / 0.62) * textOut);
    }
    const assembling = clamp((s - 5.08) / 2.02);
    if (s >= 4.18 && s < 7.43) trace(reduced ? 1 : assembling, s - 4.18, reduced ? 1 : dissolve);
    canvas.style.opacity = String(
      (reduced ? smooth((s - 4.18) / 0.56) : s >= 4.18 ? 1 : 0) * (1 - color),
    );
    art.style.opacity = String(color);
    // The art stays registered to the contours until the color transition finishes.
    art.style.transform = reduced ? 'none' : `scale(${1 + 0.012 * smooth((s - 7.42) / 5.58)})`;
    shade.style.opacity = String(color);
    hud.style.opacity = String(smooth((s - 7.24) / 0.45));
    syncFill.style.transform = `scaleX(${p})`;
    sweep.style.opacity = reduced ? '0' : String(Math.sin(clamp((s - 7.18) / 0.8) * Math.PI) * 0.1);
    sweep.style.transform = `translateX(${-60 + clamp((s - 7.18) / 0.8) * 120}%)`;
    particlesLayer.style.visibility = color > 0 ? 'visible' : 'hidden';
    if (color > 0 && !closing)
      particles.forEach((node, i) => {
        node.style.opacity = String(color * (0.12 + 0.28 * (0.5 + 0.5 * Math.sin(s * 0.9 + i))));
        node.style.transform = `translate(${Math.sin(s * 0.4 + i) * 8}px,${-s * (2 + (i % 3))}px)`;
      });
    subtitle.style.opacity = String(smooth((s - 7.6) / 0.4) * (1 - smooth((s - 12.65) / 0.25)));
    if (Math.abs(t - lastUI) > 60 || t === 0 || t >= duration) {
      lastUI = t;
      ratio.textContent = `${(p * 100).toFixed(2).padStart(5, '0')}%`;
      syncPhase.textContent = s < 6.5 ? 'INITIALIZING' : p < 1 ? 'SYNCHRONIZING' : 'SYNC COMPLETE';
      timecode.textContent = `00:${String(Math.floor(s)).padStart(2, '0')}:${String(Math.floor((s % 1) * 30)).padStart(2, '0')}`;
      slider.value = String(s);
      elapsedLabel.innerHTML = `${s.toFixed(1).padStart(4, '0')} <span>/ 14.0s</span>`;
      root.dataset.elapsed = s.toFixed(2);
    }
  }
  function updateButton() {
    pause.textContent = playing ? '暂停' : '继续';
  }
  function stop() {
    playing = false;
    cancelAnimationFrame(frame);
    frame = 0;
    updateButton();
  }
  function finish(skipped = false) {
    stop();
    elapsed = duration;
    render(elapsed);
    completed = true;
    root.classList.add('finished');
    pause.textContent = '已结束';
    pause.disabled = true;
    $('.end-description').textContent = skipped ? '已跳过开场动画' : '开场预览结束';
    send('complete', { skipped });
  }
  function tick(now) {
    if (!playing) return;
    if (window.AEMEATH_EXTERNAL) {
      if (!window.AEMEATH_WINDOW_ACTIVE()) {
        lastVisibleFrame = null;
        frame = requestAnimationFrame(tick);
        return;
      }
      // Electron can suspend frames while its window is covered or minimized.
      // Do not count the gap as time the animation was on screen.
      if (lastVisibleFrame !== null)
        elapsed = Math.min(duration, elapsed + Math.min(100, now - lastVisibleFrame));
      lastVisibleFrame = now;
    } else {
      elapsed = Math.min(duration, now - origin);
    }
    render(elapsed);
    if (elapsed >= duration) {
      finish();
      return;
    }
    frame = requestAnimationFrame(tick);
  }
  function play() {
    if (!loaded) return;
    if (elapsed >= duration) elapsed = 0;
    completed = false;
    root.classList.remove('finished');
    pause.disabled = false;
    origin = performance.now() - elapsed;
    lastVisibleFrame = null;
    playing = true;
    updateButton();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  }
  function replay() {
    revealed = false;
    hiddenPause = false;
    stop();
    elapsed = 0;
    lastUI = -Infinity;
    render(0);
    play();
  }
  $('#replay').addEventListener('click', replay);
  $('.replay-end').addEventListener('click', replay);
  pause.addEventListener('click', () => {
    hiddenPause = false;
    if (playing) {
      if (!window.AEMEATH_EXTERNAL) elapsed = Math.min(duration, performance.now() - origin);
      stop();
      render(elapsed);
    } else play();
  });
  $('.skip').addEventListener('click', () => finish(true));
  slider.addEventListener('input', () => {
    hiddenPause = false;
    stop();
    elapsed = Number(slider.value) * 1000;
    if (elapsed >= duration) {
      finish();
      return;
    }
    lastUI = -Infinity;
    completed = false;
    root.classList.remove('finished');
    pause.disabled = false;
    render(elapsed);
  });
  window.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === 'KeyB') {
      event.preventDefault();
      if (!$('#settings-dialog').open) openSettings();
      return;
    }
    if ($('#settings-dialog').open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(true);
    }
    if (
      event.code === 'Space' &&
      event.target.tagName !== 'INPUT' &&
      event.target.tagName !== 'BUTTON'
    ) {
      event.preventDefault();
      if (!embedded) pause.click();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (embedded) return;
    if (document.hidden && playing) {
      elapsed = Math.min(duration, performance.now() - origin);
      hiddenPause = true;
      stop();
    } else if (!document.hidden && hiddenPause && !completed) {
      hiddenPause = false;
      play();
    }
  });
  window.launcherUI = { openSettings };
  function ready() {
    if (loaded) return;
    loaded = true;
    render(0);
    send('ready');
    if (window.AEMEATH_OPEN_SETTINGS || new URLSearchParams(location.search).has('settings'))
      openSettings();
    else play();
  }
  function failed() {
    stop();
    $('#asset-error').hidden = false;
    send('assetError');
  }
  let savedImages = {},
    pendingImages = {},
    busy = false;
  const settings = $('#settings-dialog'),
    status = $('#settings-status');
  const textFields = [
    {
      key: 'introTitle',
      input: '#intro-title',
      target: '.boot-title',
      fallback: bootTitle.textContent,
      limit: 16,
    },
    {
      key: 'introCaption',
      input: '#intro-caption',
      target: '.boot-caption',
      fallback: '',
      limit: 48,
    },
    {
      key: 'artworkSubtitle',
      input: '#artwork-subtitle',
      target: '#subtitle',
      fallback: '从这里，开始你的下一次创作。',
      limit: 60,
    },
  ];
  const textValue = (images, field) =>
    typeof images[field.key] === 'string'
      ? images[field.key].slice(0, field.limit)
      : field.fallback;
  function displayedArtwork(images) {
    const artwork = images.artwork || assets.artwork;
    if (!motionPreference.matches) return artwork;
    if (!images.artwork) return assets.poster || artwork;
    if (!artwork.startsWith('data:image/gif;')) return artwork;
    return images.artworkPoster || assets.poster || assets.artwork;
  }
  function thumbnails() {
    $('#avatar-preview').src = pendingImages.avatar || assets.avatar;
    $('#artwork-preview').src = displayedArtwork(pendingImages);
    $('#wallpaper-strength').value = String(pendingImages.wallpaperStrength ?? 42);
    $('#wallpaper-value').textContent = $('#wallpaper-strength').value + '%';
    for (const field of textFields) $(field.input).value = textValue(pendingImages, field);
  }
  function openSettings() {
    if (settings.open) return;
    hiddenPause = false;
    stop();
    pendingImages = { ...savedImages };
    thumbnails();
    status.textContent = '图片与文字保存在本机。修改后点击「保存并预览」；关闭则放弃本次修改。';
    settings.returnValue = '';
    settings.showModal();
    send('settings-open');
  }
  function setBusy(value) {
    busy = value;
    settings.querySelectorAll('input,button').forEach((node) => (node.disabled = value));
  }
  async function applyImages(images) {
    art.src = displayedArtwork(images);
    avatarImage.src = images.avatar || assets.avatar;
    await Promise.all([art.decode(), avatarImage.decode()]);
    const paths = preparePaths(images.contours || window.CONTOUR_PATHS || []);
    fragments = prepareFragments(paths);
    lastTrace = -1;
    if (!paths.length) throw new Error('图片轮廓数据缺失');
    for (const field of textFields) $(field.target).textContent = textValue(images, field);
    // Chinese and Latin characters take different amounts of space.
    const titleWidth = Array.from(bootTitle.textContent).reduce(
      (sum, char) => sum + (/^[\x00-\x7f]$/.test(char) ? 0.55 : 1),
      0,
    );
    bootTitle.classList.toggle('long-title', titleWidth > 6);
    send('background', {
      image: images.artwork || assets.artwork,
      poster: images.artworkPoster,
      strength: images.wallpaperStrength ?? 42,
    });
  }
  for (const field of textFields)
    $(field.input).addEventListener('input', (event) => {
      pendingImages[field.key] = event.target.value.slice(0, field.limit);
    });
  $('#wallpaper-strength').addEventListener('input', (event) => {
    pendingImages.wallpaperStrength = Number(event.target.value);
    $('#wallpaper-value').textContent = event.target.value + '%';
  });
  $('#image-settings').addEventListener('click', openSettings);
  if (window.AEMEATH_EXTERNAL) {
    $('#restore-appearance').hidden = false;
    $('#restore-appearance').addEventListener('click', () => send('restore'));
  }
  settings.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  settings.addEventListener('close', () => {
    if (!loaded) return;
    if (settings.returnValue === 'preview') {
      send('settings-close');
      replay();
    } else finish(true);
  });
  for (const kind of ['avatar', 'artwork'])
    $('#' + kind + '-file').addEventListener('change', async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      setBusy(true);
      status.textContent = kind === 'artwork' ? '正在为新背景生成线稿…' : '正在准备头像…';
      // Let the progress text paint before the one-time contour computation.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      try {
        pendingImages = {
          ...pendingImages,
          ...(await window.imageSettings.importImage(file, kind)),
        };
        thumbnails();
        status.textContent = '图片已准备好，点击「保存并预览」应用。';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        setBusy(false);
        event.target.value = '';
      }
    });
  $('#reset-images').addEventListener('click', () => {
    pendingImages = {};
    thumbnails();
    status.textContent = '已选用默认图片、文字和背景显现程度，点击「保存并预览」应用。';
  });
  $('#preview-images').addEventListener('click', async () => {
    setBusy(true);
    status.textContent = '正在保存…';
    try {
      await applyImages(pendingImages);
      await window.imageSettings.save(pendingImages);
      savedImages = { ...pendingImages };
      settings.close('preview');
    } catch (error) {
      await applyImages(savedImages);
      status.textContent = '保存失败，原设置已保留：' + error.message;
    } finally {
      setBusy(false);
    }
  });
  window.imageSettings
    .load()
    .catch(() => ({}))
    .then(async (images) => {
      savedImages = images;
      try {
        await applyImages(images);
      } catch {
        savedImages = {};
        await applyImages({});
      }
      ready();
    })
    .catch(failed);
})();
