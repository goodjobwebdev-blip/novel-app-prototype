import { NOVELAI_TEXT } from '../../shared/ai/novelai.ts'
import type { AiProvider, AiSettings } from '../../shared/ai/ai-settings'

export type ProviderProfile = Pick<AiSettings, 'apiKey' | 'baseUrl' | 'prunaGatewayUrl' | 'mainThinkingEffort' | 'supportThinkingEffort' | 'codexThinkingEffort' | 'chatThinkingEffort' | 'mainModel' | 'supportModel' | 'chatModel' | 'chatModelContextLength' | 'codexModel' | 'mainModelContextLength' | 'supportModelContextLength' | 'codexModelContextLength' | 'mainEffectiveContextLimit' | 'codexEffectiveContextLimit'>
export const DEFAULT_LITELLM_BASE_URL = 'https://webdev.serveblog.net:9447/v1'
const endpoints: Record<AiProvider, string> = {
  novelai: NOVELAI_TEXT, nanogpt: 'https://api.nano-gpt.com/api/v1', openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1', deepseek: 'https://api.deepseek.com',
  litellm: DEFAULT_LITELLM_BASE_URL, compatible: '', fake: '',
}

// Catalogs and completions must agree even when a legacy connection has no URL.
export function textProviderBaseUrl(provider: AiProvider, configured?: string): string {
  if (!isTextProvider(provider)) throw new Error('Unknown text provider. Select a connection in AI settings.')
  if (typeof configured === 'string') {
    if (provider === 'compatible' || provider === 'litellm') return configured
    if (provider === 'nanogpt' && configured.trim() && configured.trim().replace(/\/+$/, '') !== 'https://nano-gpt.com/api/v1') return configured
  }
  return endpoints[provider]
}

export function switchProviderProfile(current: AiSettings, provider: AiProvider): AiSettings {
  if (provider === current.provider) return current
  const { mainThinkingEffort, supportThinkingEffort, codexThinkingEffort, chatThinkingEffort, apiKey, baseUrl, mainModel, supportModel, chatModel, chatModelContextLength, codexModel, mainModelContextLength, supportModelContextLength, codexModelContextLength, mainEffectiveContextLimit, codexEffectiveContextLimit } = current
  const profiles = { ...current.providerProfiles, [current.provider]: {
    mainThinkingEffort, supportThinkingEffort, codexThinkingEffort, chatThinkingEffort, apiKey, baseUrl,
    ...(current.provider === 'litellm' && { prunaGatewayUrl: current.prunaGatewayUrl }),
    mainModel, supportModel, chatModel, chatModelContextLength, codexModel, mainModelContextLength, supportModelContextLength, codexModelContextLength, mainEffectiveContextLimit, codexEffectiveContextLimit,
  } }
  const profile = profiles[provider] ?? { mainModel: '', supportModel: '', codexModel: '', mainEffectiveContextLimit: '', codexEffectiveContextLimit: '' }
  // A partial legacy profile must never inherit the outgoing key or endpoint.
  const connection = forTextProvider(current, provider)
  return { ...current, mainThinkingEffort: 'default', supportThinkingEffort: 'default', codexThinkingEffort: 'default', chatThinkingEffort: 'default', chatModel: '', chatModelContextLength: undefined, mainModelContextLength: undefined, supportModelContextLength: undefined, codexModelContextLength: undefined, ...profile,
    provider, apiKey: connection.apiKey, baseUrl: connection.baseUrl, prunaGatewayUrl: connection.prunaGatewayUrl, providerProfiles: profiles }
}

export const textProviders: Record<AiProvider, string> = {
  novelai: 'NovelAI', openrouter: 'OpenRouter', nanogpt: 'NanoGPT', openai: 'OpenAI', deepseek: 'DeepSeek Origin',
  litellm: 'LiteLLM', compatible: 'OpenAI-compatible', fake: 'Fake (testing)',
}
export const textRoles = ['main', 'support', 'codex', 'chat', 'character', 'autocomplete'] as const
export type TextRole = typeof textRoles[number]
export type RoleProviders = Partial<Record<TextRole, AiProvider>>

export function isTextProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && Object.hasOwn(textProviders, value)
}

// Book and World archives use the same provider:model keys as local storage.
export function isTextModelMetadata(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([key, length]) => {
    const separator = key.indexOf(':')
    return separator > 0 && isTextProvider(key.slice(0, separator)) && /^\S/.test(key.slice(separator + 1))
      && Number.isSafeInteger(length) && length > 0
  })
}

// Portable selections contain IDs only, never connection objects or credentials.
export function normalizeRoleProviders(value: unknown): RoleProviders | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid text role providers.')
  const choices: RoleProviders = {}
  for (const [name, provider] of Object.entries(value)) {
    const role = textRoles.find(key => key === name)
    if (!role || !isTextProvider(provider)) throw new Error('Invalid text role provider.')
    choices[role] = provider
  }
  return Object.keys(choices).length ? choices : undefined
}

type Roles = Pick<AiSettings, 'roleProviders' | 'provider'>
export function roleProvider(settings: Roles, role: TextRole): AiProvider {
  return settings.roleProviders?.[role] ?? settings.provider
}

// An upgrade must not start sending excerpts to a previously unsupported default.
export function allowsAutocomplete(settings: Roles) {
  const provider = roleProvider(settings, 'autocomplete')
  return provider !== 'novelai' && (Boolean(settings.roleProviders?.autocomplete) ||
    provider === 'fake' || provider === 'nanogpt' || provider === 'litellm')
}

// Use the current connection as authoritative, even if its key has been cleared.
// A saved inactive connection supplies only credentials, never its legacy models.
export function forTextProvider(settings: AiSettings, provider: AiProvider): AiSettings {
  const saved = provider === settings.provider ? settings : settings.providerProfiles?.[provider]
  const baseUrl = textProviderBaseUrl(provider, saved?.baseUrl)
  const apiKey = provider !== 'fake' && typeof saved?.apiKey === 'string' ? saved.apiKey : ''
  if (saved === settings && baseUrl === settings.baseUrl && apiKey === settings.apiKey) return settings
  return { ...settings, provider, apiKey, baseUrl, prunaGatewayUrl: provider === 'litellm' ? saved?.prunaGatewayUrl : undefined }
}

export function effectiveProvider(settings: AiSettings, role: TextRole) {
  if ((role === 'codex' || role === 'chat' || role === 'character') && !settings[`${role}Model`].trim()) {
    return roleProvider(settings, 'main')
  }
  return roleProvider(settings, role)
}

export function forTextRole(settings: AiSettings, role: TextRole): AiSettings {
  return forTextProvider(settings, effectiveProvider(settings, role))
}
