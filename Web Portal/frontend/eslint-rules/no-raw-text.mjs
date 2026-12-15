// Arabic version (Dec 2026): no raw English in a finished screen file (src/locales/finished.json) — on-screen text and
// user-facing attributes go through t() so they can be translated. A warning ("ratchet"): turned on file by file as
// each is converted, so new work can't add untranslated text to a finished file. Brand names and other text that is
// never translated sit in an element with translate="no" (or <kbd>/<code>).
const ATTRS = new Set(['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'label', 'confirmLabel', 'keepLabel', 'subtitle']);
const SKIP = new Set(['kbd', 'code', 'pre', 'style', 'script']);
// Words — but not an example address or link (you@company.com, https://…), which reads the same in any language.
const words = (s) => typeof s === 'string' && /[A-Za-z]{2,}/.test(s) && !/^\s*(\S+@\S+\.\S+|https?:\/\/\S+)\s*$/.test(s);

function skipped(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type !== 'JSXElement') continue;
    const open = p.openingElement;
    if (open.name.type === 'JSXIdentifier' && SKIP.has(open.name.name)) return true;
    if (open.attributes.some((a) => a.type === 'JSXAttribute' && a.name.name === 'translate' && a.value?.value === 'no')) return true;
  }
  return false;
}

/** The plain strings an expression shows ('x', a ? 'x' : 'y', a ?? 'x', a || 'x', a && 'x'). */
function shown(expr) {
  if (!expr) return [];
  if (expr.type === 'Literal' && words(expr.value)) return [expr];
  if (expr.type === 'TemplateLiteral' && expr.expressions.length === 0 && words(expr.quasis[0]?.value.cooked)) return [expr];
  if (expr.type === 'ConditionalExpression') return [...shown(expr.consequent), ...shown(expr.alternate)];
  if (expr.type === 'LogicalExpression') return shown(expr.right);
  return [];
}

export default {
  meta: { type: 'suggestion', docs: { description: 'Text people read goes through t() (Arabic version).' }, schema: [], messages: { raw: 'Untranslated text "{{text}}": wrap it in t() (lib/i18n).' } },
  create(context) {
    const report = (node, text) => context.report({ node, messageId: 'raw', data: { text: String(text).trim().slice(0, 40) } });
    return {
      JSXText(node) {
        if (words(node.value) && !skipped(node)) report(node, node.value);
      },
      JSXAttribute(node) {
        if (!ATTRS.has(node.name.name) || !node.value || skipped(node)) return;
        if (node.value.type === 'Literal' && words(node.value.value)) report(node.value, node.value.value);
        else if (node.value.type === 'JSXExpressionContainer') for (const s of shown(node.value.expression)) report(s, s.value ?? s.quasis[0].value.cooked);
      },
      JSXExpressionContainer(node) {
        if (node.parent.type !== 'JSXElement' && node.parent.type !== 'JSXFragment') return;
        if (skipped(node)) return;
        for (const s of shown(node.expression)) report(s, s.value ?? s.quasis[0].value.cooked);
      },
    };
  },
};
