// The editable part of the system prompt. The application adds its turn
// protocol, the frozen opening and the selected history independently.
export const defaultTurnStyle = `Write one visual novel turn. Follow the story language, point of view, tense and style. Use the scene plan to guide pacing. Give characters distinct voices, goals and limits on what they know. Show a concrete consequence of the player's choice. Stop at the next natural decision without a routine closing question.`
export const defaultTurnPrompt = defaultTurnStyle + ' Hold the picture until the visual focus changes.'
export const defaultImagePrompt = `Illustrate one full scene, without text, captions or interface elements.
{{direction}}
Focus on {{focus}}.
Setting: {{setting}}.
Time: {{time}}.
{{expression}}
{{pose}}`

export const turnVariables = ['{{book}}', '{{scene}}', '{{player}}', '{{language}}', '{{pov}}', '{{tense}}', '{{style}}']
export const imageVariables = ['{{direction}}', '{{focus}}', '{{setting}}', '{{time}}', '{{expression}}', '{{pose}}']

// Substitute once. A name or an AI-authored direction containing another
// placeholder is literal story data, never another template.
export function interpolate(template: string, values: Record<string, string | undefined>) {
  return template.replace(/\{\{(\w+)\}\}/g, (token, key: string) => Object.hasOwn(values, key) ? values[key] ?? '' : token)
}

type ImageValues = {
  direction: string
  focus?: string
  setting?: string
  time?: string
  expression?: string
  pose?: string
}

export function renderImagePrompt(template: string, values: ImageValues) {
  const lines = template.split(/\r?\n/).map(line => {
    // Drop optional lines like "Time: {{time}}." if their data is absent.
    const fields = imageVariables.filter(token => line.includes(token))
    if (fields.length && fields.every(token => !values[token.slice(2, -2) as keyof ImageValues])) return ''
    return interpolate(line, values)
  })
  if (!template.includes('{{direction}}')) lines.push(values.direction)
  return lines.filter(Boolean).join('\n')
}
