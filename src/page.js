// The part of farmhand that has to run inside the page: finding elements, hit-testing a
// point, reading state. It never clicks, types or dispatches events: all input comes
// from the Mach side as real pointer and key events. Embedded into the binary at build.
(() => {
  if (window.__farmhand) return;

  // A visible pointer marker for screenshots. pointer-events:none, so it takes no input.
  const cursor = () => {
    if (window.__farmhand_nocursor || window.top !== window || !document.documentElement) return;
    if (document.querySelector('farmhand-cursor')) return;
    const d = document.createElement('farmhand-cursor');
    d.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2px solid #e11;background:rgba(238,17,17,.25);left:-100px;top:-100px;transition:transform .08s';
    document.documentElement.appendChild(d);
    addEventListener('mousemove', (e) => { d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', () => { d.style.transform = 'scale(.6)'; }, true);
    addEventListener('mouseup', () => { d.style.transform = ''; }, true);
  };

  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
    return getComputedStyle(el).visibility !== 'hidden';
  };

  // "css", "text=Save", "xpath=//a" (or a leading //). Returns every match.
  const find = (selector) => {
    if (typeof selector !== 'string' || !selector) throw new Error('empty selector');
    if (selector.startsWith('text=')) {
      let want = selector.slice(5).trim();
      const exact = want.length > 1 && want[0] === '"' && want[want.length - 1] === '"';
      if (exact) want = want.slice(1, -1);
      const low = want.toLowerCase();
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const out = [];
      const walk = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
      for (let n = walk.currentNode; n; n = walk.nextNode()) {
        if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.tagName === 'FARMHAND-CURSOR') continue;
        const t = norm(n.tagName === 'INPUT' ? (n.type === 'button' || n.type === 'submit' ? n.value : '') : n.innerText);
        if (!(exact ? t === want : t.toLowerCase().includes(low))) continue;
        // keep only the deepest element carrying the text
        if ([...n.children].some((c) => { const ct = norm(c.innerText); return exact ? ct === want : ct.toLowerCase().includes(low); })) continue;
        out.push(n);
      }
      return out;
    }
    if (selector.startsWith('xpath=') || selector.startsWith('//')) {
      const x = selector.startsWith('xpath=') ? selector.slice(6) : selector;
      const snap = document.evaluate(x, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      const out = [];
      for (let i = 0; i < snap.snapshotLength; i++) if (snap.snapshotItem(i).nodeType === 1) out.push(snap.snapshotItem(i));
      return out;
    }
    if (/^(role|label|placeholder|alt|title|testid)=/.test(selector)) throw new Error(`"${selector}": only css, text= and xpath= selectors are supported`);
    return [...document.querySelectorAll(selector)];
  };

  const one = (selector) => {
    const all = find(selector);
    if (all.length > 1) {
      const vis = all.filter(visible);
      if (vis.length === 1) return vis[0];
      throw new Error(`"${selector}" matches ${all.length} elements; make it unique`);
    }
    return all[0] || null;
  };

  const describe = (n) => {
    if (!n) return 'nothing';
    let s = n.tagName.toLowerCase();
    if (n.id) s += '#' + n.id;
    if (typeof n.className === 'string' && n.className.trim()) s += '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.');
    const t = (n.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return t ? `${s} "${t}"` : s;
  };

  // What would a real click at (x, y) land on, and is that the element or inside it?
  const hitTest = (el, x, y) => {
    let hit = document.elementFromPoint(x, y);
    while (hit && hit.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    let ok = false;
    for (let n = hit; n; n = n.parentNode || n.host || null) if (n === el) { ok = true; break; }
    if (!ok && hit && hit.closest) {
      const label = hit.closest('label');
      if (label && label.control === el) ok = true;
    }
    return { ok, hit: describe(hit) };
  };

  const api = {
    cursor,

    // Where on screen is this target right now? target: "selector" or {selector, at:[dx, dy]}.
    point(target) {
      cursor();
      const selector = typeof target === 'string' ? target : target && target.selector;
      const at = target && typeof target === 'object' ? target.at : null;
      let el;
      try { el = one(selector); } catch (e) { return { fatal: String(e.message || e) }; }
      if (!el) return { found: false, problem: `no element matches "${selector}"` };
      if (!visible(el)) return { found: false, problem: `"${selector}" is not visible` };
      let r = el.getBoundingClientRect();
      const vw = innerWidth, vh = innerHeight;
      if (r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw || (r.top < 0 && r.bottom <= vh) || (r.bottom > vh && r.top >= 0 && r.height <= vh)) {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        r = el.getBoundingClientRect();
      }
      let x, y;
      if (at) { x = r.left + at[0]; y = r.top + at[1]; } else {
        // centre of the part of the element that is inside the viewport
        x = (Math.max(r.left, 0) + Math.min(r.right, vw)) / 2;
        y = (Math.max(r.top, 0) + Math.min(r.bottom, vh)) / 2;
      }
      x = Math.round(x); y = Math.round(y); // a real pointer sits on whole pixels
      const h = hitTest(el, x, y);
      return {
        found: true, x, y, ok: h.ok, hit: h.hit,
        disabled: !!(el.matches && el.matches(':disabled')),
        box: `${r.left},${r.top},${r.width},${r.height}`,
        selector,
      };
    },

    isVisible(selector) { try { return find(selector).some(visible); } catch (e) { return false; } },

    // Check every condition once; the Mach side polls. Returns what failed and what was seen.
    expect(c) {
      if (typeof c === 'string') c = { selector: c };
      const fails = [], seen = {};
      const clip = (s) => (s.length > 300 ? s.slice(0, 300) + '…' : s);
      try {
        if (c.url != null) { seen.url = location.href; if (!seen.url.includes(c.url)) fails.push(`url should contain "${c.url}"`); }
        if (c.title != null) { seen.title = document.title; if (!seen.title.includes(c.title)) fails.push(`title should contain "${c.title}"`); }
        if (c.js != null) { seen.js = (0, eval)(String(c.js)); if (!seen.js) fails.push(`js should be truthy: ${c.js}`); }
        if (c.selector != null) {
          const all = find(c.selector);
          seen.count = all.length;
          if (c.count != null && all.length !== c.count) fails.push(`count should be ${c.count}`);
          if (c.hidden) {
            seen.visible = all.some(visible);
            if (seen.visible) fails.push('should be hidden');
          } else if (c.count == null || c.count > 0) {
            if (!all.length) fails.push('no element matches');
            else {
              const el = all.find(visible) || all[0];
              seen.visible = visible(el);
              if (c.visible !== false && !seen.visible) fails.push('should be visible');
              const text = () => clip((el.innerText == null ? el.textContent || '' : el.innerText).trim());
              if (c.text != null) { seen.text = text(); if (!seen.text.includes(c.text)) fails.push(`text should contain "${c.text}"`); }
              if (c.exactText != null) { seen.text = text(); if (seen.text !== c.exactText) fails.push(`text should equal "${c.exactText}"`); }
              if (c.value != null) { seen.value = String(el.value); if (seen.value !== c.value) fails.push(`value should equal "${c.value}"`); }
              if (c.checked != null) { seen.checked = !!el.checked; if (seen.checked !== c.checked) fails.push(`checked should be ${c.checked}`); }
              if (c.focused != null) { seen.focused = el === document.activeElement; if (seen.focused !== c.focused) fails.push(`focused should be ${c.focused}`); }
              if (c.hovered != null) { seen.hovered = el.matches(':hover'); if (seen.hovered !== c.hovered) fails.push(`hovered should be ${c.hovered}`); }
            }
          }
        }
      } catch (e) { fails.push(String(e.message || e)); }
      let seenJson;
      try { seenJson = JSON.stringify(seen); } catch (e) { seenJson = '{}'; }
      return { fails: fails.join('; '), seen: JSON.parse(seenJson || '{}') };
    },

    // The page as an outline of what a person could read or operate.
    snapshot(selector) {
      let root;
      try { root = selector && selector !== 'body' ? one(selector) : document.body; } catch (e) { return String(e.message || e); }
      if (!root) return `no element matches "${selector}"`;
      const lines = [];
      const role = (el) => {
        const r = el.getAttribute('role');
        if (r) return r;
        const t = el.tagName.toLowerCase();
        if (t === 'a' && el.hasAttribute('href')) return 'link';
        if (t === 'button' || (t === 'input' && /^(button|submit|reset)$/.test(el.type))) return 'button';
        if (t === 'input') return el.type === 'checkbox' ? 'checkbox' : el.type === 'radio' ? 'radio' : 'textbox';
        if (t === 'textarea') return 'textbox';
        if (t === 'select') return 'combobox';
        if (/^h[1-6]$/.test(t)) return 'heading';
        if (t === 'img') return 'img';
        if (t === 'canvas') return 'canvas';
        return '';
      };
      const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('placeholder') || el.getAttribute('title') || (el.tagName === 'INPUT' ? el.value : '') || '').trim();
      const walk = (el, depth) => {
        if (lines.length > 400 || !visible(el) || el.tagName === 'FARMHAND-CURSOR') return;
        const r = role(el);
        let d = depth;
        if (r) {
          const own = (name(el) || (el.innerText || '').trim().replace(/\s+/g, ' ')).slice(0, 80);
          const b = el.getBoundingClientRect();
          let line = `${'  '.repeat(depth)}- ${r}${own ? ` "${own}"` : ''}`;
          if (el.id) line += ` #${el.id}`;
          if (el.matches(':disabled')) line += ' [disabled]';
          if (el === document.activeElement) line += ' [focused]';
          if ((r === 'textbox' || r === 'combobox') && el.value) line += ` value="${String(el.value).slice(0, 60)}"`;
          if (r === 'checkbox' || r === 'radio') line += el.checked ? ' [checked]' : '';
          line += ` @${Math.round(b.left + b.width / 2)},${Math.round(b.top + b.height / 2)}`;
          lines.push(line);
          d = depth + 1;
          if (r === 'button' || r === 'link' || r === 'heading') return;
        } else {
          const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
          if (own) lines.push(`${'  '.repeat(depth)}- text "${own.slice(0, 100)}"`);
        }
        for (const c of el.children) walk(c, d);
      };
      walk(root, 0);
      return lines.join('\n');
    },

    page() { return { url: location.href, title: document.title, width: innerWidth, height: innerHeight, ready: document.readyState, locked: !!document.pointerLockElement }; },
  };

  Object.defineProperty(window, '__farmhand', { value: api, configurable: true, enumerable: false });
  cursor();
})();
