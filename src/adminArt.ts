// The game's own item pictures on the admin page. The game stylesheet is loaded scoped to `.gameArt`, so its
// rules (buttons, cards, body) can't change how the admin page looks; only boxes marked `.gameArt` get them.
import gameCss from './style.css?inline';
import { addSprite } from './sprite';

function splitSelectors(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** `:root` (the colour and font variables) becomes the box itself; page-level `html` and `body` rules are dropped. */
const scopeSel = (sel: string) => {
  if (/^(html|body)(?![\w-])/.test(sel)) return '';
  const m = /^:root(?![\w-])/.exec(sel);
  return m ? '.gameArt' + sel.slice(m[0].length) : `.gameArt ${sel}`;
};
function scopeRules(list: CSSRuleList): string {
  let out = '';
  for (const r of Array.from(list)) {
    if (r instanceof CSSStyleRule) { const sel = splitSelectors(r.selectorText).map(scopeSel).filter(Boolean); if (sel.length) out += `${sel.join(',')}{${r.style.cssText}}`; }
    else if (r instanceof CSSMediaRule) out += `@media ${r.conditionText}{${scopeRules(r.cssRules)}}`;
    else if (r instanceof CSSSupportsRule) out += `@supports ${r.conditionText}{${scopeRules(r.cssRules)}}`;
    else if (r instanceof CSSFontFaceRule || r instanceof CSSImportRule) continue;
    else out += r.cssText; // keyframes and the like
  }
  return out;
}
let ready = false;
/** Adds the scoped game styles and the drawings once. */
export function useGameArt() {
  if (ready) return;
  ready = true;
  const raw = new CSSStyleSheet();
  raw.replaceSync(gameCss);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(scopeRules(raw.cssRules) + '.gameArt{color:var(--text);font-family:var(--body)}');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  addSprite();
}
