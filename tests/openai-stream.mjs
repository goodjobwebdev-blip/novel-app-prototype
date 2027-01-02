// A native Responses stream ends with response.completed and the complete output.
export const responseEvent = event => 'event: ' + event.type + '\n' + 'data: ' + JSON.stringify(event) + '\n\n'
export const responseMessage = text => ({
  type: 'message', role: 'assistant', status: 'completed',
  content: [{ type: 'output_text', text, annotations: [] }],
})
export const completed = (output, usage) => ({
  type: 'response.completed', response: { status: 'completed', output, usage },
})
export function openAIStream(text) {
  return new Response(responseEvent({ type: 'response.output_text.delta', delta: text }) +
    responseEvent(completed([responseMessage(text)])), { headers: { 'Content-Type': 'text/event-stream' } })
}
