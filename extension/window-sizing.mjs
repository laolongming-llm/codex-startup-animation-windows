export function installConditionalRules(manifest) {
  const key = Symbol.for('codex.resize.conditional.v1');
  if (window[key]) return window[key].status;
  if (
    !CSS.supports('max-width', 'revert-rule') ||
    !CSS.supports('max-width', 'if(media(width >= 1px):1px;else:revert-rule)')
  )
    throw Error('Unsupported conditional CSS');
  if (location.protocol !== 'app:' || !document.querySelector('[data-sidebar-navigation-root]'))
    throw Error('Unexpected document');
  const sheets = [...document.styleSheets].filter(
    (s) =>
      !s.disabled &&
      !s.media.length &&
      s.ownerNode instanceof HTMLLinkElement &&
      new URL(s.href).protocol === 'app:' &&
      new URL(s.href).host === location.host &&
      new URL(s.href).pathname.endsWith('/assets/async/c3db79ed303e.css'),
  );
  if (sheets.length !== 1 || manifest.length !== 12) throw Error('Unknown responsive stylesheet');
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.inert = true;
  probe.style.cssText =
    'position:fixed;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
  const shadow = probe.attachShadow({ mode: 'closed' }),
    testStyle = document.createElement('style'),
    sample = document.createElement('span');
  testStyle.textContent =
    'span{max-width:73px;min-width:13px;--fallback:17px}span{max-width:if(media(width < 0px):91px;else:revert-rule);min-width:if(media(width >= 0px):23px;else:revert-rule);--fallback:if(media(width < 0px):29px;else:revert-rule)}';
  shadow.append(testStyle, sample);
  document.body.append(probe);
  try {
    const result = getComputedStyle(sample);
    if (
      result.maxWidth !== '73px' ||
      result.minWidth !== '23px' ||
      result.getPropertyValue('--fallback').trim() !== '17px'
    )
      throw Error('Conditional cascade unavailable in this renderer');
  } finally {
    probe.remove();
  }
  const [source] = sheets,
    owner = source.ownerNode;
  const layers = [...source.cssRules].filter(
    (r) => r instanceof CSSLayerBlockRule && r.name === 'utilities',
  );
  if (layers.length !== 1) throw Error('Unknown utilities layer');
  const [layer] = layers,
    props = new CSSStyleSheet(),
    plan = [],
    seen = new Set();
  function* signatures(rules) {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        yield* signatures(rule.cssRules);
        continue;
      }
      if (!(rule instanceof CSSStyleRule) || !rule.style.length)
        throw Error('Unexpected responsive style');
      yield JSON.stringify([
        rule.selectorText,
        ...[...rule.style].map((k) => [k, rule.style.getPropertyPriority(k)]),
      ]);
    }
  }
  for (const [hint, text, next] of manifest) {
    props.replaceSync(text);
    const expected = props.cssRules[0];
    const hits = [];
    for (let i = Math.max(0, hint - 24); i < Math.min(layer.cssRules.length, hint + 25); i++) {
      const r = layer.cssRules[i];
      if (r instanceof CSSMediaRule && r.cssText === expected.cssText) hits.push(i);
    }
    if (hits.length !== 1 || seen.has(hits[0])) throw Error('Responsive group mismatch');
    const originals = [...signatures(expected.cssRules)];
    seen.add(hits[0]);
    props.replaceSync(next);
    const group = props.cssRules[0];
    if (
      !(group instanceof CSSSupportsRule) ||
      !group.cssRules.length ||
      JSON.stringify([...signatures(group.cssRules)]) !== JSON.stringify(originals)
    )
      throw Error('Unsupported conditional declarations');
    plan.push({ index: hits[0], text, next });
  }
  const changed = [];
  let watcher,
    retired = false;
  function restore() {
    if (retired) return;
    retired = true;
    watcher?.disconnect();
    try {
      if (owner.sheet !== source || ![...source.cssRules].includes(layer)) return;
      for (const rec of changed.toReversed()) {
        let i = rec.index;
        if (layer.cssRules[i] !== rec.live) i = [...layer.cssRules].indexOf(rec.live);
        if (i >= 0 && rec.live.cssText === rec.expected) {
          layer.insertRule(rec.text, i);
          layer.deleteRule(i + 1);
        }
      }
    } finally {
      if (window[key]?.restore === restore) delete window[key];
    }
  }
  try {
    for (const rec of plan) {
      layer.insertRule(rec.next, rec.index);
      try {
        layer.deleteRule(rec.index + 1);
      } catch (e) {
        layer.deleteRule(rec.index);
        throw e;
      }
      const live = layer.cssRules[rec.index];
      changed.push({ ...rec, live, expected: live.cssText });
    }
    const status = { groups: changed.length, active: true };
    window[key] = { restore, status };
    watcher = new MutationObserver(() => {
      if (!owner.isConnected || owner.sheet !== source || source.disabled || source.media.length)
        restore();
    });
    watcher.observe(owner, { attributes: true });
    watcher.observe(owner.parentNode, { childList: true });
    watcher.observe(document.documentElement, { childList: true });
    return status;
  } catch (e) {
    restore();
    throw e;
  }
}

export function localizeCaptionInset(owner, sourceSheet) {
  const token = '--spacing-token-safe-header-right',
    scope = 'data-aemeath-caption-scope';
  const selector = '.' + CSS.escape('pe-(--spacing-token-safe-header-right)') + ',.header-valUh7';
  const read = () => owner.style.getPropertyValue(token).trim();
  const length = (value) => /^\d+(?:\.\d+)?px$/.test(value);
  const first = read();
  if (
    !length(first) ||
    !owner.matches('[data-app-shell-frame]') ||
    owner.hasAttribute(scope) ||
    owner.matches(selector)
  )
    return null;
  const consumers = [...owner.querySelectorAll(selector)];
  if (!consumers.length) return null;
  const pads = () =>
    consumers.map((el) => {
      const css = getComputedStyle(el);
      return [css.paddingRight, css.paddingInlineEnd];
    });
  const before = pads(),
    style = document.createElement('style');
  if (sourceSheet.ownerNode.nonce) style.nonce = sourceSheet.ownerNode.nonce;
  style.textContent =
    '[' +
    scope +
    ']{' +
    token +
    ':0px!important}[' +
    scope +
    '] :is(' +
    selector +
    '){' +
    token +
    ':' +
    first +
    '!important}';
  let last = first,
    active = true,
    mirror;
  function dispose() {
    if (!active) return;
    active = false;
    mirror?.disconnect();
    style.remove();
    owner.removeAttribute(scope);
  }
  try {
    owner.setAttribute(scope, '');
    document.head.append(style);
    if (
      style.sheet?.cssRules.length !== 2 ||
      getComputedStyle(owner).getPropertyValue(token).trim() !== '0px' ||
      JSON.stringify(before) !== JSON.stringify(pads())
    ) {
      dispose();
      return null;
    }
    const local = style.sheet.cssRules[1].style;
    mirror = new MutationObserver(() => {
      if (
        !owner.isConnected ||
        !style.isConnected ||
        !sourceSheet.ownerNode?.isConnected ||
        sourceSheet.ownerNode.sheet !== sourceSheet ||
        sourceSheet.disabled
      ) {
        dispose();
        return;
      }
      const next = read();
      if (next === last) return;
      if (!length(next)) {
        dispose();
        return;
      }
      local.setProperty(token, next, 'important');
      last = next;
    });
    mirror.observe(owner, { attributes: true, attributeFilter: ['style'] });
    mirror.observe(sourceSheet.ownerNode, { attributes: true });
    mirror.observe(document.head, { childList: true });
    return { owner, dispose, isActive: () => active && owner.isConnected && style.isConnected };
  } catch {
    dispose();
    return null;
  }
}
