// Prompt 116d: no-undef style scope check for a source file, run as a plain Node child
// process (jest's runtime cannot require the ESM build of @babel/traverse; Node can).
// Usage: node tests/helpers/scope-check.js <file>
// Prints JSON: { ok: true, hits: ["NAME (line N)", ...] } or { ok: false, error }.
const fs = require('fs')

const GLOBALS = new Set([
  // language
  'undefined', 'NaN', 'Infinity', 'globalThis', 'arguments',
  'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'JSON', 'Date',
  'RegExp', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError',
  'AggregateError', 'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'Proxy', 'Reflect', 'Intl',
  'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array',
  'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'Uint8ClampedArray', 'BigInt64Array',
  'BigUint64Array', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent',
  'decodeURIComponent', 'encodeURI', 'decodeURI', 'escape', 'unescape', 'eval', 'structuredClone',
  'queueMicrotask',
  // browser
  'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage', 'console',
  'alert', 'confirm', 'prompt', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'requestAnimationFrame', 'cancelAnimationFrame', 'URL', 'URLSearchParams', 'Blob', 'File', 'FileReader',
  'FormData', 'Headers', 'Request', 'Response', 'AbortController', 'Image', 'HTMLElement', 'Element',
  'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'atob', 'btoa', 'crypto', 'performance',
  'getComputedStyle', 'matchMedia', 'IntersectionObserver', 'ResizeObserver', 'MutationObserver',
  'TextEncoder', 'TextDecoder', 'DOMParser', 'XMLHttpRequest', 'WebSocket', 'Notification', 'screen',
  'open', 'print', 'scrollTo', 'innerWidth', 'innerHeight', 'self', 'caches', 'indexedDB',
  // node-ish (Next inlines process.env)
  'process', 'require', 'module', 'exports', 'Buffer', '__dirname', '__filename',
  // react
  'React',
])

function check(src) {
  const parser = require('@babel/parser')
  const t = require('@babel/traverse')
  const traverse = t.default || t
  const ast = parser.parse(src, { sourceType: 'module', plugins: ['jsx'] })
  const hits = []
  traverse(ast, {
    'Identifier|JSXIdentifier'(p) {
      const name = p.node.name
      if (GLOBALS.has(name)) return
      if (p.isJSXIdentifier()) {
        // Only component-style tags / member roots are references; lowercase tags are DOM.
        if (!/^[A-Z]/.test(name)) return
        if (p.parentPath.isJSXAttribute()) return
        if (p.parentPath.isJSXMemberExpression() && p.parentPath.node.object !== p.node) return
      } else if (!p.isReferencedIdentifier()) {
        return
      }
      if (p.scope.hasBinding(name, { noGlobals: true })) return
      hits.push(`${name} (line ${p.node.loc.start.line})`)
    },
  })
  return hits
}

if (require.main === module) {
  let out
  try {
    out = { ok: true, hits: check(fs.readFileSync(process.argv[2], 'utf8')) }
  } catch (e) {
    out = { ok: false, error: String((e && e.message) || e) }
  }
  process.stdout.write(JSON.stringify(out))
}

module.exports = { check, GLOBALS }
