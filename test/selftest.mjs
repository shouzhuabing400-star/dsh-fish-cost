// 离线自测：不启动 DSH，直接跑客户端模块的注册与计费逻辑。
// 运行：node test/selftest.mjs
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

let failures = 0
function check(label, actual, expected) {
  const ok = Object.is(actual, expected)
  if (!ok) failures += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : ` -> ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`))
}

// —— 假 React ————————————————————————————————————————————————
const react = {
  useState(init) {
    return [typeof init === 'function' ? init() : init, () => {}]
  },
  useEffect() {},
  createElement(type, props, ...children) {
    return { type, props: props || {}, children }
  },
}

// —— 假 DOM / window ——————————————————————————————————————————
const appended = []
const document = {
  createElement(tag) {
    return {
      tagName: tag.toUpperCase(),
      dataset: {},
      textContent: '',
      removed: false,
      remove() {
        this.removed = true
      },
    }
  },
  head: { appendChild(node) { appended.push(node) } },
  querySelectorAll() {
    return []
  },
}

// —— 假 slots / ctx ———————————————————————————————————————————
const registrations = []
const slots = {
  inject(slot, cb) {
    cb()
    for (const reg of registrations) reg.slot = slot
  },
  register(options, component) {
    registrations.push({ options, component })
    return () => {}
  },
}
const localeService = {
  getLocale: () => ({ active: 'zh-CN' }),
  subscribe: () => () => {},
}
const ctx = {
  get: (service) => (service === 'slots' ? slots : service === 'locale' ? localeService : undefined),
  effect: (fn) => fn(),
}

let loaded
const window = {
  __ModuleLoader__: {
    load(mod) {
      loaded = mod
    },
  },
}

new Function('window', 'document', 'navigator', source)(window, document, { language: 'zh-CN' })
const mod = loaded.factory((id) => {
  if (id !== 'react') throw new Error('unexpected require: ' + id)
  return react
})
check('module.name', mod.name, 'dsh-fish-cost')
check('module.inject', JSON.stringify(mod.inject), JSON.stringify(['slots']))
mod.apply(ctx)
check('registered one slot', registrations.length, 1)
check('slot name', registrations[0].options.name, 'conversation.chat.turnTail')
check('slot id', registrations[0].options.id, 'dsh-fish-cost')
check('slot order', registrations[0].options.order, 1000)

const component = registrations[0].component
// 组件外面还包了一层负责注入 locale 的壳，这里按 React 的方式逐层展开。
function render(props) {
  let node = component(props)
  while (node !== null && node !== undefined && typeof node.type === 'function') {
    node = node.type(node.props)
  }
  return node
}

function turnWith(data, turn = 7) {
  return {
    turn,
    data: {
      get(key) {
        return key === 'turn-tail' ? data : undefined
      },
    },
  }
}

// 1) 正常一轮：flash 档，10K 未命中输入 / 90K 缓存命中 / 2K 输出
const usage = {
  uncachedInputTokens: 10000,
  cacheReadTokens: 90000,
  cacheWriteTokens: 0,
  outputTokens: 2000,
  totalTokens: 102000,
  routes: [{ provider: 'deepseek', model: 'deepseek-flash' }],
}
let node = render({ turn: turnWith({ tokenUsage: usage, closing: null }), seq: 9, openFile() {} })
check('renders an element', node.type, 'div')
check('zh cost text', node.children[0], '≈¥0.02')
check('className', node.props.className, 'dsh-fish-cost')
check('inline style hugs action row', node.props.style.margin, '0 0 -12px')
check('inline style is flex', node.props.style.display, 'inline-flex')
check('tooltip has tokens', node.props.title.includes('用量 102.0K tok'), true)
check('tooltip has pricing', node.props.title.includes('DeepSeek-V4-Flash'), true)
check('tooltip has model', node.props.title.includes('deepseek-flash'), true)
check('data-turn', node.props['data-turn'], '7')

// 2) 便宜到不足一分钱：保留三位
const tiny = {
  uncachedInputTokens: 1000,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 100,
  totalTokens: 1100,
  routes: [{ provider: 'deepseek', model: 'deepseek-flash' }],
}
node = render({ turn: turnWith({ tokenUsage: tiny }), seq: 9 })
check('tiny uses 3 decimals', node.children[0], '≈¥0.001')

// 3) 没有 usage：不渲染
check('no usage -> null', render({ turn: turnWith({ closing: null }), seq: 9 }), null)
// 4) 没有 turn-tail data：不渲染
check('no tail data -> null', render({ turn: turnWith(undefined), seq: 9 }), null)
// 5) 全零：不渲染
check('zero usage -> null', render({
  turn: turnWith({
    tokenUsage: { uncachedInputTokens: 0, outputTokens: 0, totalTokens: 0 },
  }),
  seq: 9,
}), null)

// 6) 没有路由时用 closing.providerMetadata
const metaOnlyUsage = {
  uncachedInputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 1000000,
  totalTokens: 1000000,
}
node = render({
  turn: turnWith({
    tokenUsage: metaOnlyUsage,
    closing: { finalNode: { providerMetadata: { provider: 'deepseek', model: 'deepseek-reasoner' } } },
  }),
  seq: 9,
})
check('reasoner 1M output', node.children[0], '≈¥16.00')

// 7) 缓存写入按输入价
const cacheWrite = {
  uncachedInputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 1000000,
  outputTokens: 0,
  totalTokens: 1000000,
  routes: [{ model: 'deepseek-chat' }],
}
node = render({ turn: turnWith({ tokenUsage: cacheWrite }), seq: 9 })
check('cache write billed as input', node.children[0], '≈¥2.00')

// 8) 英文界面走美元档
localeService.getLocale = () => ({ active: 'en-US' })
node = render({ turn: turnWith({ tokenUsage: usage }), seq: 9 })
check('en cost text', node.children[0], '≈$0.002')
localeService.getLocale = () => ({ active: 'zh-CN' })

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
