// DSH 每轮花费 · 客户端半边
//
// 位置：conversation.chat.turnTail（list / session scope）。
//   这一串条目渲染在「已完成的一轮」底部、复制/赞/踩/分享/用量那一整行之前。
// 数据：条目 owner props 里的 `turn` 是 ui-chat 的 TurnLocation，它的
//   `turn.data.get('turn-tail')` 就是 ui-chat 自己发布的 TurnTailChatData，
//   里面带 `tokenUsage`（本轮所有 attempt 的 provider 真实用量）。
//   不接 RPC、不改宿主，重放历史会话也能复现。
window.__ModuleLoader__.load({
  id: 'dsh-fish-cost',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const react = require('react')

    const name = 'dsh-fish-cost'
    const inject = ['slots']

    /** 官方 DeepSeek 价目，单位：元（或美元）/ 每 100 万 token。缓存写入按输入价计。 */
    /**
     * 官方价（2026-12 现行，元/百万 token），分高峰与空闲两档。
     * 来源：https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
     * 高峰 = 北京时间周一至周五 09:00-12:00、14:00-18:00；其余（含周末、法定节假日）按空闲价。
     * 美元价按 7.2 汇率折算，仅英文界面用。
     */
    const PRICING = {
      'deepseek-v4-pro': {
        label: 'DeepSeek-V4-Pro',
        cny: {
          peak: { input: 9, cacheRead: 0.3, output: 27 },
          off: { input: 4.5, cacheRead: 0.15, output: 13.5 },
        },
        usd: {
          peak: { input: 1.25, cacheRead: 0.0417, output: 3.75 },
          off: { input: 0.625, cacheRead: 0.0208, output: 1.875 },
        },
      },
      'deepseek-v4-flash': {
        label: 'DeepSeek-V4.1-Flash',
        cny: {
          peak: { input: 2, cacheRead: 0.04, output: 8 },
          off: { input: 1, cacheRead: 0.02, output: 4 },
        },
        usd: {
          peak: { input: 0.2778, cacheRead: 0.00556, output: 1.111 },
          off: { input: 0.1389, cacheRead: 0.00278, output: 0.5556 },
        },
      },
      'deepseek-chat': {
        label: 'DeepSeek-Chat（旧价，已下线）',
        cny: {
          peak: { input: 2, cacheRead: 0.2, output: 3 },
          off: { input: 2, cacheRead: 0.2, output: 3 },
        },
        usd: {
          peak: { input: 0.28, cacheRead: 0.07, output: 0.42 },
          off: { input: 0.28, cacheRead: 0.07, output: 0.42 },
        },
      },
      'deepseek-reasoner': {
        label: 'DeepSeek-Reasoner（旧价，已下线）',
        cny: {
          peak: { input: 4, cacheRead: 1, output: 16 },
          off: { input: 4, cacheRead: 1, output: 16 },
        },
        usd: {
          peak: { input: 0.55, cacheRead: 0.14, output: 2.19 },
          off: { input: 0.55, cacheRead: 0.14, output: 2.19 },
        },
      },
    }

    /** 本轮没记录模型时的兜底档（profile 默认模型 deepseek-flash）。 */
    const DEFAULT_MODEL = 'deepseek-flash'

    function pickPricing(model) {
      const m = String(model).toLowerCase()
      if (m.includes('reasoner')) return PRICING['deepseek-reasoner']
      if (m.includes('chat') || m.includes('v3')) return PRICING['deepseek-chat']
      if (m.includes('flash')) return PRICING['deepseek-v4-flash']
      return PRICING['deepseek-v4-pro']
    }

    /**
     * 现在是不是高峰时段：北京时间周一至周五 09:00-12:00、14:00-18:00。
     * 官方按「服务端收到请求的时间」判时段，这里用本地时间近似——差几分钟的边界可忽略。
     */
    function isPeakNow() {
      try {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Shanghai',
          weekday: 'short',
          hour: '2-digit',
          hour12: false,
        }).formatToParts(new Date())
        const weekday = parts.find((p) => p.type === 'weekday').value
        const hour = Number(parts.find((p) => p.type === 'hour').value)
        if (weekday === 'Sat' || weekday === 'Sun') return false
        return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
      } catch {
        return false
      }
    }

    /** 一位小数够看就一位，K/M 压缩；与宿主「265K tok」的写法一致。 */
    function compact(n) {
      if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M'
      if (n >= 1000) return (n / 1000).toFixed(1) + 'K'
      return String(Math.round(n))
    }

    /** 小于一分钱时多留两位，避免显示成 ¥0.00。 */
    function formatCost(cost) {
      if (!Number.isFinite(cost) || cost <= 0) return '0.00'
      if (cost >= 0.01) return cost.toFixed(2)
      if (cost >= 0.001) return cost.toFixed(3)
      return cost.toFixed(4)
    }

    function isCnyLocale(localeId) {
      return /^zh/i.test(String(localeId))
    }

    function number(value) {
      const n = typeof value === 'number' ? value : Number(value)
      return Number.isFinite(n) && n > 0 ? n : 0
    }

    function text(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    /** 与宿主操作行同款的小字：紧贴操作行上方，低调、不抢视线。 */
    const COST_STYLE = {
      display: 'inline-flex',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: '4px',
      margin: '0 0 -12px',
      fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
      lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))',
      color: 'var(--dsw-alias-label-tertiary)',
      whiteSpace: 'nowrap',
      userSelect: 'none',
      cursor: 'default',
      fontVariantNumeric: 'tabular-nums',
    }

    /**
     * 这一轮的花费。
     * @param props turnTail owner props：{ turn, seq, openFile }，外加 renderSlot 注入的标准 props。
     */
    function TurnCost(props) {
      const locale = props.__dshFishCostLocale
      const [localeId, setLocaleId] = react.useState(() => readLocaleId(locale))
      react.useEffect(() => {
        if (locale === undefined || locale === null || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => setLocaleId(readLocaleId(locale)))
      }, [locale])

      const turn = props.turn
      const data = turn !== undefined && turn !== null && turn.data !== undefined
        ? turn.data.get('turn-tail')
        : undefined
      const usage = data !== undefined && data !== null ? data.tokenUsage : undefined
      if (usage === undefined || usage === null) return null

      const uncached = number(usage.uncachedInputTokens)
      const cacheRead = number(usage.cacheReadTokens)
      const cacheWrite = number(usage.cacheWriteTokens)
      const output = number(usage.outputTokens)
      const total = number(usage.totalTokens) || uncached + cacheRead + cacheWrite + output
      if (uncached + cacheRead + cacheWrite + output === 0) return null

      const routes = Array.isArray(usage.routes) ? usage.routes : []
      const lastRoute = routes.length > 0 ? routes[routes.length - 1] : undefined
      const closing = data !== null && data !== undefined ? data.closing : undefined
      const finalNode = closing !== null && closing !== undefined ? closing.finalNode : undefined
      const meta = finalNode !== null && finalNode !== undefined ? finalNode.providerMetadata : undefined
      const routedModel = text(lastRoute !== null && lastRoute !== undefined ? lastRoute.model : '')
      const model = routedModel || text(meta !== null && meta !== undefined ? meta.model : '') || DEFAULT_MODEL

      const cny = isCnyLocale(localeId)
      const pricing = pickPricing(model)
      const peak = isPeakNow()
      const tier = cny ? pricing.cny : pricing.usd
      const price = peak ? tier.peak : tier.off
      const cost = (
        uncached * price.input
        + cacheRead * price.cacheRead
        + cacheWrite * price.input
        + output * price.output
      ) / 1000000

      const unit = cny ? '¥' : '$'
      const lines = []
      lines.push(cny
        ? '本轮花费 ≈' + unit + formatCost(cost) + '（估算值，仅供参考）'
        : 'Turn cost ≈' + unit + formatCost(cost) + ' (estimate, for reference only)')
      lines.push(cny
        ? '用量 ' + compact(total) + ' tok：输入 ' + compact(uncached)
          + '（缓存命中 ' + compact(cacheRead)
          + (cacheWrite > 0 ? '、缓存写入 ' + compact(cacheWrite) : '') + '）'
          + ' · 输出 ' + compact(output)
        : 'Tokens ' + compact(total) + ': input ' + compact(uncached)
          + ' (cache read ' + compact(cacheRead)
          + (cacheWrite > 0 ? ', cache write ' + compact(cacheWrite) : '') + ')'
          + ' · output ' + compact(output))
      lines.push(cny
        ? '按 ' + pricing.label + ' · ' + (peak ? '高峰' : '空闲') + '时段单价：输入 ' + unit + price.input + '/M · 缓存命中 ' + unit + price.cacheRead + '/M · 输出 ' + unit + price.output + '/M'
        : 'Pricing (' + pricing.label + ', ' + (peak ? 'peak' : 'off-peak') + '): input ' + unit + price.input + '/M · cache read ' + unit + price.cacheRead + '/M · output ' + unit + price.output + '/M')
      if (routedModel) {
        lines.push((cny ? '本轮模型 ' : 'Model ') + routedModel)
      } else if (model === DEFAULT_MODEL) {
        lines.push(cny ? '本轮没有记录模型，按默认 ' + DEFAULT_MODEL + ' 档估算' : 'No model recorded; estimated on the default ' + DEFAULT_MODEL + ' tier')
      }

      return react.createElement('div', {
        className: 'dsh-fish-cost',
        style: COST_STYLE,
        title: lines.join('\n'),
        'data-dsh-fish-cost': '',
        'data-model': model,
        'data-turn': String(turn !== null && turn !== undefined && typeof turn.turn === 'number' ? turn.turn : ''),
      }, '≈' + unit + formatCost(cost))
    }

    function readLocaleId(locale) {
      try {
        if (locale !== undefined && locale !== null && typeof locale.getLocale === 'function') {
          const snapshot = locale.getLocale()
          if (snapshot !== null && snapshot !== undefined && typeof snapshot.active === 'string' && snapshot.active.length > 0) {
            return snapshot.active
          }
        }
      } catch (error) {
        // 读不到就退回浏览器语言，绝不让插件报错。
      }
      return typeof navigator !== 'undefined' && typeof navigator.language === 'string' && navigator.language.length > 0
        ? navigator.language
        : 'zh-CN'
    }

    const apply = (ctx) => {
      const slots = ctx.get('slots')
      if (slots === undefined) return
      const locale = ctx.get('locale')

      const TurnCostEntry = (props) => react.createElement(TurnCost, {
        ...props,
        __dshFishCostLocale: locale,
      })

      slots.inject('conversation.chat.turnTail', () => slots.register(
        {
          name: 'conversation.chat.turnTail',
          id: 'dsh-fish-cost',
          order: 1000,
          label: () => (isCnyLocale(readLocaleId(locale)) ? '本轮花费' : 'Turn cost'),
        },
        TurnCostEntry,
      ))
    }

    exports.name = name
    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
