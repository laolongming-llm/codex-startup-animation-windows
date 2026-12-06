// Runtime-only appearance layer. No writes to the installed application.
export function installRenderer(
  payload,
  mount,
  playMovie,
  installConditionalRules,
  localizeCaptionInset,
) {
  if (window.top !== window) return { installed: false, reason: 'child-frame' };
  function readWithDeadline(read, timeout = 2500) {
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Startup settings read timed out')), timeout);
    });
    return Promise.race([read, deadline]).finally(() => clearTimeout(timer));
  }
  async function readImages() {
    const reader = document.createElement('iframe');
    reader.hidden = true;
    reader.tabIndex = -1;
    reader.setAttribute('aria-hidden', 'true');
    document.body.appendChild(reader);
    try {
      return await readWithDeadline(mount(reader.contentWindow, true), 4500);
    } finally {
      reader.remove();
    }
  }
  const previous = window.__aemeathExtension;
  if (previous) {
    if (payload.openSettings) previous.openSettings();
    return { installed: true, alreadyActive: true };
  }
  let frame = null,
    watchdog = 0,
    observer = null,
    priorFocus = null,
    disposed = false,
    pendingBackground = null;
  let ready = false,
    completed = false,
    skipped = false,
    phase = 'loading',
    wallpaperURL = null,
    lastImage = null,
    settingsRequested = false;
  let movie = null,
    movieMetrics = null,
    openFrameSettings = null,
    posterShown = false,
    wallpaperTimer = 0,
    wallpaperIdle = 0;
  const root = document.documentElement;
  const before = new Map(
    ['--aemeath-wallpaper', '--aemeath-wash'].map((key) => [
      key,
      [root.style.getPropertyValue(key), root.style.getPropertyPriority(key)],
    ]),
  );
  const originalAttribute = root.getAttribute('data-aemeath-skin');
  const style = document.createElement('style');
  style.id = 'aemeath-extension-style';
  style.textContent = payload.skin;
  const preferenceKey = 'aemeath.startup-animation.enabled.v1';
  // These width rules are evaluated on the elements that use them. This keeps a
  // window resize from invalidating styles for every mounted sidebar and chat row.
  let resizeIdle = 0,
    checkedSheet = null;
  const resizeKey = Symbol.for('codex.resize.conditional.v1');
  let captionScope = null;
  function updateCaptionScope() {
    const owner = panel?.closest('[data-app-shell-frame]');
    if (captionScope?.owner === owner && captionScope?.isActive()) return;
    captionScope?.dispose();
    captionScope = null;
    if (owner && checkedSheet && window[resizeKey]) {
      try {
        captionScope = localizeCaptionInset(owner, checkedSheet);
      } catch {
        /* Native caption styles remain available. */
      }
    }
  }
  function watchResponsiveStyles() {
    if (window[resizeKey] && completed && !disposed) {
      updateCaptionScope();
      return;
    }
    if (disposed || !completed || !panel?.isConnected || resizeIdle || window[resizeKey]) return;
    const target = document.querySelector(
      'link[rel~="stylesheet"][href$="assets/async/c3db79ed303e.css"]',
    )?.sheet;
    if (!target || target.disabled || target === checkedSheet) return;
    checkedSheet = target;
    const apply = () => {
      resizeIdle = 0;
      if (disposed || !completed || !panel?.isConnected) {
        checkedSheet = null;
        return;
      }
      try {
        installConditionalRules(payload.responsiveRules);
        updateCaptionScope();
      } catch {
        /* Fall back to the original responsive rules on other builds. */
      }
    };
    resizeIdle = window.requestIdleCallback
      ? requestIdleCallback(apply, { timeout: 1200 })
      : setTimeout(apply, 80);
  }
  function responsiveSheetLoaded(event) {
    if (
      event.target instanceof HTMLLinkElement &&
      event.target.href.endsWith('/assets/async/c3db79ed303e.css')
    )
      watchResponsiveStyles();
  }
  document.addEventListener('load', responsiveSheetLoaded, true);
  function previousStartupChoice() {
    try {
      return window.localStorage.getItem(preferenceKey) !== '0';
    } catch {
      return true;
    }
  }
  // A Web Storage write can still be queued when Electron exits. A strict
  // IndexedDB commit makes the preference durable before the UI acknowledges it.
  function startupPreference(value) {
    const writing = typeof value === 'boolean';
    return new Promise((resolve, reject) => {
      const open = window.indexedDB.open('codex-startup-windows-images', 1);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains('settings'))
          open.result.createObjectStore('settings');
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = writing
            ? db.transaction('settings', 'readwrite', { durability: 'strict' })
            : db.transaction('settings', 'readonly');
          const store = tx.objectStore('settings'),
            field = 'startup-animation-enabled';
          const request = writing ? store.put(value, field) : store.get(field);
          tx.oncomplete = () => {
            db.close();
            resolve(
              writing
                ? value
                : typeof request.result === 'boolean'
                  ? request.result
                  : previousStartupChoice(),
            );
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error || new Error('无法保存启动动画设置'));
          };
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    });
  }
  const switchFooter = document.createElement('div');
  switchFooter.className = 'aemeath-startup-footer';
  const startupSwitch = document.createElement('button');
  startupSwitch.id = 'aemeath-startup-switch';
  startupSwitch.type = 'button';
  startupSwitch.disabled = true;
  startupSwitch.setAttribute('role', 'switch');
  startupSwitch.setAttribute('aria-label', '启动动画');
  startupSwitch.setAttribute('aria-description', '下次从桌面快捷方式启动时生效');
  const switchLabel = document.createElement('span');
  switchLabel.className = 'aemeath-switch-label';
  switchLabel.textContent = '启动动画';
  const track = document.createElement('span');
  track.className = 'aemeath-switch-track';
  track.setAttribute('aria-hidden', 'true');
  startupSwitch.appendChild(track);
  switchFooter.append(switchLabel, startupSwitch);
  let startupEnabled = true,
    savingStartupChoice = false;
  const preferenceChannel =
    typeof BroadcastChannel === 'function' ? new BroadcastChannel(preferenceKey) : null;
  function updateSwitch() {
    startupSwitch.setAttribute('aria-checked', String(startupEnabled));
    startupSwitch.title = startupEnabled
      ? '启动动画已开启，点击关闭（下次启动生效）'
      : '启动动画已关闭，点击开启（下次启动生效）';
  }
  startupSwitch.addEventListener('click', async () => {
    if (startupSwitch.disabled || savingStartupChoice) return;
    savingStartupChoice = true;
    startupSwitch.setAttribute('aria-busy', 'true');
    try {
      const enabled = await startupPreference(!startupEnabled);
      if (disposed) return;
      startupEnabled = enabled;
      updateSwitch();
      try {
        window.localStorage.setItem(preferenceKey, enabled ? '1' : '0');
      } catch {}
      preferenceChannel?.postMessage('changed');
    } catch {
      startupSwitch.title = '开关未保存，请重试';
    } finally {
      savingStartupChoice = false;
      startupSwitch.removeAttribute('aria-busy');
    }
  });
  async function syncPreference() {
    if (disposed || startupSwitch.disabled || savingStartupChoice) return;
    try {
      const enabled = await readWithDeadline(startupPreference());
      if (!disposed && !startupSwitch.disabled && !savingStartupChoice) {
        startupEnabled = enabled;
        updateSwitch();
      }
    } catch {}
  }
  function preferenceChanged(event) {
    if (event.key === preferenceKey || event.key === null) syncPreference();
  }
  if (preferenceChannel) preferenceChannel.onmessage = syncPreference;
  window.addEventListener('storage', preferenceChanged);
  let panel = null,
    rail = null,
    leftShell = null,
    placementFrame = 0;
  function schedulePlacement() {
    if (!disposed && !placementFrame) placementFrame = window.requestAnimationFrame(placeSwitch);
  }
  const switchResize = new ResizeObserver(schedulePlacement);
  const switchStructure = new MutationObserver((records) => {
    if (
      !switchFooter.isConnected ||
      startupSwitch.parentNode !== switchFooter ||
      (panel && !panel.isConnected) ||
      (rail && !rail.isConnected) ||
      (switchFooter.hasAttribute('data-compact') &&
        records.some((r) => r.target === rail?.parentElement))
    ) {
      schedulePlacement();
    }
  });
  function placeSwitch() {
    placementFrame = 0;
    if (disposed) return;
    const nextPanel = document.querySelector('[data-sidebar-navigation-root]');
    const nextRail = document.querySelector('[data-app-navigation-rail]');
    const nextShell = (nextPanel || nextRail)?.closest('.app-shell-left-panel');
    if (nextPanel !== panel || nextRail !== rail || nextShell !== leftShell) {
      switchResize.disconnect();
      panel = nextPanel;
      rail = nextRail;
      leftShell = nextShell;
      for (const el of [panel, rail, leftShell]) if (el) switchResize.observe(el);
    }
    if (startupSwitch.parentNode !== switchFooter) switchFooter.appendChild(startupSwitch);
    if (
      panel &&
      panel.clientWidth >= 136 &&
      (!leftShell || leftShell.clientWidth >= 136) &&
      !panel.closest('[inert],[aria-hidden="true"]')
    ) {
      switchFooter.removeAttribute('data-compact');
      if (switchFooter.parentNode !== panel) panel.appendChild(switchFooter);
    } else if (rail) {
      switchFooter.setAttribute('data-compact', '');
      if (switchFooter.parentNode !== rail) rail.insertBefore(switchFooter, rail.lastElementChild);
    } else {
      switchFooter.remove();
    }
    watchResponsiveStyles();
  }
  const wallpaper = document.createElement('div');
  wallpaper.className = 'aemeath-wallpaper-layer';
  wallpaper.setAttribute('aria-hidden', 'true');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let requestedBackground = null,
    wallpaperVideo = null,
    videoFailed = false;
  function removeWallpaperVideo() {
    const video = wallpaperVideo;
    if (!video) return;
    wallpaperVideo = null;
    delete wallpaper.dataset.videoReady;
    video.onplaying = null;
    video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
  function fallbackVideo(video) {
    if (wallpaperVideo !== video) return;
    videoFailed = true;
    background(requestedBackground);
  }
  function updateVideoVisibility() {
    const video = wallpaperVideo;
    if (!video) return;
    if (document.hidden) {
      video.pause();
      return;
    }
    video.play().catch((error) => {
      if (!document.hidden && error.name !== 'AbortError') fallbackVideo(video);
    });
  }
  function startWallpaperVideo() {
    if (wallpaperVideo) return;
    const video = document.createElement('video');
    wallpaperVideo = video;
    video.className = 'aemeath-wallpaper-video';
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.tabIndex = -1;
    video.onplaying = () => {
      if (wallpaperVideo === video) wallpaper.dataset.videoReady = '';
    };
    video.onerror = () => fallbackVideo(video);
    video.src = payload.wallpaperMovie;
    wallpaper.appendChild(video);
    updateVideoVisibility();
  }
  function updateMotionPreference() {
    if (requestedBackground) background(requestedBackground);
  }
  function removeOverlay() {
    clearTimeout(watchdog);
    observer?.disconnect();
    observer = null;
    movie?.dispose();
    movie = null;
    openFrameSettings = null;
    frame?.remove();
    frame = null;
    if (priorFocus?.isConnected) priorFocus.focus();
    priorFocus = null;
  }
  function armWatchdog() {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      finishPlayback(true, movie?.quality('startup-timeout') ?? null);
    }, 25000);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    removeOverlay();
    style.remove();
    wallpaper.remove();
    pendingBackground = null;
    if (resizeIdle) {
      if (window.cancelIdleCallback) cancelIdleCallback(resizeIdle);
      else clearTimeout(resizeIdle);
    }
    document.removeEventListener('load', responsiveSheetLoaded, true);
    captionScope?.dispose();
    captionScope = null;
    window[resizeKey]?.restore();
    switchStructure.disconnect();
    switchResize.disconnect();
    window.cancelAnimationFrame(placementFrame);
    switchFooter.remove();
    window.removeEventListener('storage', preferenceChanged);
    preferenceChannel?.close();
    requestedBackground = null;
    removeWallpaperVideo();
    reducedMotion.removeEventListener('change', updateMotionPreference);
    document.removeEventListener('visibilitychange', updateVideoVisibility);
    cancelWallpaperUpdate();
    if (wallpaperURL) URL.revokeObjectURL(wallpaperURL);
    wallpaperURL = null;
    lastImage = null;
    originalAttribute === null
      ? root.removeAttribute('data-aemeath-skin')
      : root.setAttribute('data-aemeath-skin', originalAttribute);
    for (const [key, [value, priority]] of before)
      value ? root.style.setProperty(key, value, priority) : root.style.removeProperty(key);
    window.removeEventListener('message', message);
    window.removeEventListener('keydown', keyboard, true);
    delete window.__aemeathExtension;
  }
  function background(data) {
    if (
      typeof data.image !== 'string' ||
      !/^data:image\/(png|jpeg|webp|gif);base64,/.test(data.image)
    )
      return;
    requestedBackground = data;
    if (!style.isConnected) document.head.appendChild(style);
    const strength = Number.isFinite(data.strength) ? Math.max(0, Math.min(75, data.strength)) : 42;
    const bundled = Boolean(payload.wallpaperMovie) && data.image === payload.assets.artwork;
    const playVideo = bundled && strength > 0 && !reducedMotion.matches && !videoFailed;
    const customGif = /^data:image\/gif;/i.test(data.image);
    const still = /^data:image\/png;base64,/i.test(data.poster || '')
      ? data.poster
      : payload.assets.poster;
    const image =
      reducedMotion.matches && (bundled || customGif)
        ? still
        : bundled && playVideo
          ? payload.assets.poster
          : data.image;
    if (!playVideo) removeWallpaperVideo();
    // Large data URLs exceed CSS custom-property token limits in Chromium.
    // A short local Blob URL also avoids copying megabytes into each style value.
    if (strength > 0 && image !== lastImage) {
      const comma = image.indexOf(','),
        mime = image.slice(5, image.indexOf(';'));
      const encoded = image.slice(comma + 1);
      let bytes;
      try {
        if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(encoded);
        else {
          const binary = atob(encoded);
          bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        }
      } catch {
        // A broken local image must not block the main window or alter saved settings.
        const alreadyDefault = data.image === payload.assets.artwork && !data.poster;
        background({ image: payload.assets.artwork, strength: alreadyDefault ? 0 : strength });
        return;
      }
      const previous = wallpaperURL;
      wallpaperURL = URL.createObjectURL(new Blob([bytes], { type: mime }));
      lastImage = image;
      root.style.setProperty('--aemeath-wallpaper', `url(${JSON.stringify(wallpaperURL)})`);
      if (previous) URL.revokeObjectURL(previous);
    }
    if (strength === 0) {
      root.style.removeProperty('--aemeath-wallpaper');
      if (wallpaperURL) URL.revokeObjectURL(wallpaperURL);
      wallpaperURL = null;
      lastImage = null;
    }
    if (strength > 0 && !wallpaper.isConnected) document.body.prepend(wallpaper);
    if (strength === 0) wallpaper.remove();
    root.style.setProperty('--aemeath-wash', String(1 - strength / 100));
    root.toggleAttribute('data-aemeath-skin', strength > 0);
    if (playVideo) startWallpaperVideo();
  }
  function revealBackground() {
    if (!pendingBackground) return;
    background(pendingBackground);
    pendingBackground = null;
  }
  function cancelWallpaperUpdate() {
    clearTimeout(wallpaperTimer);
    wallpaperTimer = 0;
    if (wallpaperIdle) window.cancelIdleCallback?.(wallpaperIdle);
    wallpaperIdle = 0;
  }
  function revealPoster() {
    if (!pendingBackground || posterShown) return;
    const { strength } = pendingBackground;
    if (!payload.assets.poster || strength <= 0) {
      revealBackground();
      return;
    }
    posterShown = true;
    background({ image: payload.assets.poster, strength });
  }
  function deferAnimatedWallpaper() {
    if (!pendingBackground) return;
    const animated = pendingBackground;
    pendingBackground = null;
    const update = () => {
      wallpaperIdle = 0;
      if (!disposed) background(animated);
    };
    wallpaperTimer = setTimeout(() => {
      wallpaperTimer = 0;
      if (window.requestIdleCallback)
        wallpaperIdle = window.requestIdleCallback(update, { timeout: 1100 });
      else update();
    }, 450);
  }
  function finishPlayback(wasSkipped, metrics = null) {
    if (metrics && !wasSkipped) {
      revealPoster();
      deferAnimatedWallpaper();
    } else revealBackground();
    ready = true;
    completed = true;
    skipped = wasSkipped;
    phase = 'complete';
    movieMetrics = metrics;
    removeOverlay();
    watchResponsiveStyles();
    if (wasSkipped && !requestedBackground) {
      // Escape can arrive before the iframe finishes loading stored settings.
      readImages()
        .catch(() => ({}))
        .then((images) => {
          if (!disposed && !frame && completed && !requestedBackground)
            background(savedBackground(images));
        });
    }
  }
  function savedBackground(images) {
    return {
      image: images.artwork || payload.assets.artwork,
      poster: images.artworkPoster,
      strength: images.wallpaperStrength ?? 42,
    };
  }
  function defaultPicturesAndText(images) {
    return (
      !images.avatar &&
      !images.artwork &&
      !images.contours &&
      ['introTitle', 'introCaption', 'artworkSubtitle'].every(
        (key) => typeof images[key] !== 'string',
      )
    );
  }
  function hostReadyForMovie() {
    if (window.location.protocol !== 'app:') return true;
    // The native startup loader outlives window creation and the first paint.
    if (
      document.body.hasAttribute('data-desktop-starting') ||
      document.querySelector('body > .startup-loader,#root.startup-page-reveal')
    )
      return false;
    return !!document.querySelector(
      '[data-app-action-sidebar-thread-row],[data-app-action-sidebar-project-row],[data-testid="composer-input"]',
    );
  }
  function show(settings = false) {
    if (disposed) return;
    if (frame) {
      if (settings) {
        settingsRequested = true;
        openFrameSettings?.();
      }
      return;
    }
    cancelWallpaperUpdate();
    settingsRequested = settings;
    ready = false;
    completed = false;
    skipped = false;
    movieMetrics = null;
    posterShown = false;
    priorFocus = document.activeElement;
    phase = settings ? 'settings' : 'loading';
    frame = document.createElement('iframe');
    frame.id = 'aemeath-extension-overlay';
    frame.title = '启动动画';
    Object.assign(frame.style, {
      position: 'fixed',
      inset: '0',
      width: '100%',
      height: '100%',
      border: '0',
      zIndex: '2147483646',
      background: 'transparent',
      colorScheme: 'dark',
    });
    const current = frame;
    current.addEventListener(
      'load',
      async () => {
        if (frame !== current || disposed) return;
        try {
          const win = current.contentWindow,
            doc = win.document;
          // The video player does not need the standalone preview controls.
          const useEmbeddedStyles = () => {
            doc.body.classList.add('embedded');
            const css = doc.createElement('style');
            css.textContent = payload.css;
            doc.head.appendChild(css);
          };
          useEmbeddedStyles();
          win.AEMEATH_EXTERNAL = true;
          win.AEMEATH_ASSETS = payload.assets;
          win.AEMEATH_OPEN_SETTINGS = settingsRequested;
          win.AEMEATH_WINDOW_ACTIVE = () => !document.hidden;
          win.addEventListener('keydown', skipPreparing, true);
          // The function is compiled in the parent realm. A closure-bound bridge
          // preserves frame identity without weakening postMessage source checks.
          win.AEMEATH_SEND = (data) => message({ source: win, data });
          let canvasMounted = false;
          const mountCanvas = () => {
            if (frame !== current || disposed || canvasMounted) return;
            movie?.dispose();
            movie = null;
            ready = false;
            phase = settingsRequested ? 'settings' : 'loading';
            doc.documentElement.innerHTML = payload.html;
            useEmbeddedStyles();
            doc.body.setAttribute('data-aemeath-preparing', '');
            win.AEMEATH_OPEN_SETTINGS = settingsRequested;
            canvasMounted = true;
            try {
              mount(win);
              current.focus();
            } catch (error) {
              console.error('Aemeath extension:', error.message);
              finishPlayback(true);
            }
          };
          openFrameSettings = () => {
            settingsRequested = true;
            if (canvasMounted) win.launcherUI?.openSettings();
            else mountCanvas();
          };
          const ratio = win.innerWidth / Math.max(1, win.innerHeight);
          if (
            !settingsRequested &&
            payload.movie &&
            playMovie &&
            ratio >= 1.3 &&
            ratio <= 2.08 &&
            !win.matchMedia('(prefers-reduced-motion: reduce)').matches
          ) {
            const images = await readWithDeadline(mount(win, true), 4500).catch(() => null);
            if (frame !== current || disposed || canvasMounted) return;
            if (!settingsRequested && images && defaultPicturesAndText(images)) {
              pendingBackground = savedBackground(images);
              movie = playMovie(win, payload.movie, {
                active: win.AEMEATH_WINDOW_ACTIVE,
                hostReady: hostReadyForMovie,
                prepare: revealPoster,
                ready: () => {
                  ready = true;
                  phase = 'playing';
                },
                reveal: () => {
                  revealPoster();
                  doc.body.classList.add('closing');
                },
                finish: finishPlayback,
                fallback: mountCanvas,
                settings: openFrameSettings,
              });
              if (movie) {
                current.focus();
                return;
              }
            }
          }
          mountCanvas();
        } catch (error) {
          if (frame !== current || disposed) return;
          console.error('Aemeath extension:', error.message);
          finishPlayback(true);
        }
      },
      { once: true },
    );
    current.src = 'about:blank';
    document.body.appendChild(current);
    armWatchdog();
  }
  function message(event) {
    if (!frame || event.source !== frame.contentWindow || event.data?.type !== 'aemeath-boot')
      return;
    const data = event.data;
    if (data.action === 'background') pendingBackground = data;
    if (data.action === 'ready') {
      frame.contentDocument?.body.removeAttribute('data-aemeath-preparing');
      ready = true;
      phase = 'playing';
    }
    if (data.action === 'reveal') revealBackground();
    if (data.action === 'complete') finishPlayback(data.skipped === true);
    if (data.action === 'assetError') {
      finishPlayback(true);
    }
    if (data.action === 'settings-open') {
      phase = 'settings';
      clearTimeout(watchdog);
    }
    if (data.action === 'settings-close') {
      phase = 'playing';
      armWatchdog();
    }
    if (data.action === 'restore') dispose();
  }
  function skipPreparing(event) {
    if (event.key !== 'Escape' || !frame || ready || settingsRequested) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    finishPlayback(true);
    return true;
  }
  function keyboard(event) {
    if (skipPreparing(event)) return;
    if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === 'KeyB') {
      event.preventDefault();
      show(true);
    }
  }
  window.addEventListener('message', message);
  window.addEventListener('keydown', keyboard, true);
  reducedMotion.addEventListener('change', updateMotionPreference);
  document.addEventListener('visibilitychange', updateVideoVisibility);
  window.__aemeathExtension = {
    dispose,
    openSettings: () => show(true),
    status: () => {
      const animation = frame?.contentDocument?.querySelector('.window');
      return {
        ready,
        completed,
        skipped,
        phase,
        localizedCaption: !!captionScope?.isActive(),
        elapsed: movie?.elapsed() ?? Number(animation?.dataset.elapsed ?? 0),
        video: movie?.quality() ?? movieMetrics,
        overlay: !!frame,
        wallpaper: root.hasAttribute('data-aemeath-skin'),
        imageBytes: root.style.getPropertyValue('--aemeath-wallpaper').length,
      };
    },
  };
  async function start() {
    if (!style.isConnected) document.head.appendChild(style);
    try {
      startupEnabled = await readWithDeadline(startupPreference());
    } catch {
      startupEnabled = previousStartupChoice();
    }
    if (disposed) return;
    startupSwitch.disabled = false;
    updateSwitch();
    placeSwitch();
    switchStructure.observe(document.body, { childList: true, subtree: true });
    if (payload.openSettings || startupEnabled) {
      show(Boolean(payload.openSettings));
      return;
    }
    // Disabled at launch: restore the wallpaper without ever mounting the intro.
    const images = await readImages().catch(() => ({}));
    if (disposed || frame || completed) return;
    background(savedBackground(images));
    ready = true;
    completed = true;
    skipped = true;
    phase = 'complete';
    watchResponsiveStyles();
  }
  if (document.body) start();
  else {
    observer = new MutationObserver(() => {
      if (document.body) {
        observer.disconnect();
        observer = null;
        start();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  }
  return { installed: true };
}
