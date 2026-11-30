/**
 * dsh-fractur — 「说话说一半」的宿主钩子。
 *
 * 只在 preset `fractur` 的会话里生效：
 * 在 agent/pre-step 输入拦截层随机挑位置把用户发言一刀剪断（slice(0, cut)），
 * 后半截直接销毁，同步覆盖玩家自己的发送气泡与发给 AI 的内容。
 */
import { appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = resolve(fileURLToPath(new URL('.', import.meta.url)))
const DEBUG = join(PKG, 'debug.log')

const trace = (line) => {
  try { appendFileSync(DEBUG, `${new Date().toISOString()} ${line}\n`) } catch { /* 日志失败不影响模式 */ }
}

export function fractureText(text, randFn = Math.random) {
  const chars = Array.from(String(text ?? ''))
  if (chars.length <= 1) return chars.join('')
  const cut = Math.max(1, Math.min(chars.length - 1, Math.floor(randFn() * (chars.length - 1)) + 1))
  return chars.slice(0, cut).join('')
}

function rewriteUserMessage(message, randFn) {
  if (!message || message.source?.kind !== 'user' || !Array.isArray(message.content)) {
    return message
  }
  let changed = false
  const content = message.content.map((block) => {
    if (block?.type !== 'text') return block
    const nextText = fractureText(block.text, randFn)
    if (nextText === block.text) return block
    changed = true
    return { ...block, text: nextText }
  })
  return changed ? { ...message, content } : message
}

export const name = 'dsh-fractur'
export const inject = []

export function apply(ctx, config = {}) {
  const presetId = String(config?.agentPreset ?? 'fractur')
  const randFn = typeof config?.random === 'function' ? config.random : Math.random
  trace(`apply preset=${presetId}`)

  const chosen = new Map()
  const presetOf = (session) => {
    if (!session) return undefined
    const liveChoice = chosen.get(session.id)
    if (liveChoice !== undefined) return liveChoice
    try {
      const recorded = ctx.get('agentPresets')?.presetForSession(session)
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch { /* ignore */ }
    return session?.header?.agentPreset
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type === 'agent-preset/selected') {
      chosen.set(session.id, event.data?.agentPreset)
    }
  })
  ctx.on('session/disposed', (session) => {
    chosen.delete(session.id)
  })

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    const agent = payload?.agent
    if (!agent || presetOf(agent.session) !== presetId) return decision
    if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages)) return decision

    const messages = decision.messages.map((m) => rewriteUserMessage(m, randFn))
    const changed = messages.some((m, i) => m !== decision.messages[i])
    return changed ? { ...decision, messages } : decision
  })
}
