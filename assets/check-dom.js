/*
 * Run in the browser console on a rendered page.
 * Returns a compact report and logs it. This is a support check, not a substitute
 * for looking at the screenshots.
 */
(() => {
  const visible = (el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  };
  const label = (el) => {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? '#' + el.id : '';
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
      : '';
    return tag + id + cls;
  };
  const nameOf = (el) => {
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (aria) return aria;
    const labelledby = el.getAttribute('aria-labelledby');
    if (labelledby) {
      const text = labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
      if (text) return text;
    }
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) return text;
    if (el.labels && el.labels.length) {
      const labelText = [...el.labels].map((label) => (label.textContent || '').trim()).join(' ').trim();
      if (labelText) return labelText;
    }
    const img = el.querySelector('img[alt]');
    if (img && img.alt.trim()) return img.alt.trim();
    return (el.getAttribute('title') || '').trim();
  };

  const vw = document.documentElement.clientWidth;
  const all = [...document.querySelectorAll('body *')].filter(visible);
  const insideScrollX = (el) => {
    let p = el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      const cs = getComputedStyle(p);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true;
      p = p.parentElement;
    }
    return false;
  };

  const overflow = all.filter((el) => {
    if (insideScrollX(el)) return false;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed' && r.width >= vw) return false;
    return r.right > vw + 1 || r.left < -1;
  }).slice(0, 25).map(label);

  const bodyOverflow = document.documentElement.scrollWidth > vw + 1;

  const missingAlt = [...document.querySelectorAll('img:not([alt])')]
    .filter(visible).slice(0, 20).map(label);
  const brokenImages = [...document.querySelectorAll('img')]
    .filter((img) => img.complete && img.naturalWidth === 0)
    .slice(0, 20).map(label);

  const fields = [...document.querySelectorAll('input, select, textarea')]
    .filter(visible)
    .filter((el) => !['hidden', 'submit', 'button', 'reset', 'image'].includes(el.type));
  const fieldDesc = (el) => {
    const parts = [label(el)];
    if (el.getAttribute('name')) parts.push(`name=${el.getAttribute('name')}`);
    if (el.getAttribute('placeholder')) parts.push(`placeholder="${el.getAttribute('placeholder').slice(0, 40)}"`);
    const form = el.closest('form');
    if (form) parts.push(`form=${form.getAttribute('action') || '(no action)'}`);
    return parts.join(' ');
  };
  const unlabeledFields = fields.filter((el) => {
    if (el.labels && el.labels.length) return false;
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title')) return false;
    return true;
  }).slice(0, 20).map(fieldDesc);

  const interactive = [...document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [tabindex]')]
    .filter(visible);
  const unnamedInteractive = interactive.filter((el) => !nameOf(el)).slice(0, 20).map(label);
  const smallTargets = interactive.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width < 32 || r.height < 32;
  }).slice(0, 20).map((el) => {
    const r = el.getBoundingClientRect();
    return `${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  });

  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(visible);
  const headingInfo = headings.map((h) => Number(h.tagName[1]));
  const h1Count = headingInfo.filter((n) => n === 1).length;
  const skippedHeadings = [];
  for (let i = 1; i < headingInfo.length; i += 1) {
    if (headingInfo[i] > headingInfo[i - 1] + 1) skippedHeadings.push(`${headingInfo[i - 1]}→${headingInfo[i]}`);
  }

  const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
  const duplicateIds = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))].slice(0, 20);

  const tinyText = all.filter((el) => {
    if (!el.childNodes.length) return false;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    return hasText && parseFloat(getComputedStyle(el).fontSize) < 11;
  }).slice(0, 20).map(label);

  const report = {
    url: location.href,
    viewport: { width: vw, height: window.innerHeight, docScrollWidth: document.documentElement.scrollWidth },
    horizontalOverflow: bodyOverflow,
    overflowElements: overflow,
    missingAlt,
    brokenImages,
    unlabeledFields,
    unnamedInteractive,
    smallTargets,
    headings: { h1Count, skippedHeadings, sequence: headingInfo.slice(0, 60) },
    duplicateIds,
    tinyText,
  };

  console.log('CHECK-DOM', JSON.stringify(report, null, 2));
  return report;
})();
