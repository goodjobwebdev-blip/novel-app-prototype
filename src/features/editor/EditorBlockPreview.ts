import { beatStates, passageMarkers, type BeatState } from '../writing/scene-beats'
import { StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { documentBlocks, type LocatedBlock } from './document-projection.ts'
import { getGalleryImage } from '../images/image-store'

export type BeatMenuTrigger = { trigger: HTMLButtonElement; state: BeatState }
export type BeatAction = (item: LocatedBlock, action: 'generate' | BeatMenuTrigger) => void

function renderBeat(container: HTMLElement, item: LocatedBlock, state: BeatState, readOnly: boolean,
  edit: (item: LocatedBlock) => void, act: BeatAction) {
  container.dataset.beatState = state
  const text = item.block.text?.trim() || 'Empty beat'
  const instruction = document.createElement(readOnly ? 'div' : 'button')
  instruction.className = 'beat-instruction'
  const label = document.createElement('span')
  label.className = 'beat-label'
  label.textContent = state === 'linked' ? 'Beat' : state === 'broken' ? 'Check link' : 'Scene beat'
  const summary = document.createElement('span')
  summary.className = 'beat-summary'
  summary.textContent = text
  instruction.append(label, summary)
  container.append(instruction)
  if (readOnly) return container

  instruction.setAttribute('type', 'button')
  instruction.setAttribute('aria-label', `Edit scene beat: ${text}`)
  instruction.setAttribute('aria-haspopup', 'dialog')
  instruction.onclick = () => edit(item)
  if (state === 'pending') {
    const generate = document.createElement('button')
    generate.type = 'button'
    generate.className = 'beat-generate'
    generate.textContent = 'Generate'
    generate.setAttribute('aria-haspopup', 'dialog')
    generate.onclick = () => act(item, 'generate')
    container.append(generate)
  }
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'beat-menu'
  trigger.textContent = '⋯'
  trigger.setAttribute('aria-label', `Actions for scene beat: ${text}`)
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  // Preserve the editor selection until the menu captures it, including on touch.
  trigger.onpointerdown = event => event.preventDefault()
  trigger.onclick = () => act(item, { trigger, state })
  trigger.onkeydown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      trigger.click()
    }
  }
  container.append(trigger)
  return container
}

function renderImage(container: HTMLElement, item: LocatedBlock, bookId: string, readOnly: boolean,
  edit: (item: LocatedBlock) => void) {
  const { assetId, alt, caption } = item.block
  // Keep the control aligned with the actual photo, even for a narrow portrait.
  const photo = document.createElement('div')
  photo.className = 'editor-image-photo'
  const status = document.createElement('p')
  status.textContent = 'Loading image…'
  photo.append(status)
  container.append(photo)
  if (!readOnly) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = '⋯'
    button.title = 'Edit image'
    button.setAttribute('aria-label', 'Edit image')
    button.setAttribute('aria-haspopup', 'dialog')
    button.onclick = () => edit(item)
    photo.append(button)
  }
  if (caption) {
    const text = document.createElement('p')
    text.textContent = caption
    container.append(text)
  }
  void getGalleryImage(assetId || '').then(asset => {
    if (!container.isConnected) return
    if (!asset || asset.bookId !== bookId || asset.kind === 'video') {
      status.textContent = readOnly ? 'Image unavailable.' : 'Image unavailable. Choose a replacement.'
      return
    }
    const image = document.createElement('img')
    image.alt = alt || ''
    image.onerror = () => {
      status.textContent = 'Image could not be loaded.'
      image.replaceWith(status)
    }
    container.dataset.objectUrl = URL.createObjectURL(asset.image)
    image.src = container.dataset.objectUrl
    status.replaceWith(image)
  }).catch(() => { status.textContent = 'Image could not be loaded.' })
  return container
}

class BlockWidget extends WidgetType {
  constructor(readonly item: LocatedBlock, readonly bookId: string, readonly edit: (item: LocatedBlock) => void, readonly readOnly: boolean, readonly beatAction: BeatAction, readonly beatState?: BeatState) { super() }
  eq(other: BlockWidget) { return this.beatState === other.beatState && JSON.stringify(this.item) === JSON.stringify(other.item) && this.bookId === other.bookId && this.readOnly === other.readOnly }
  toDOM() {
    const container = document.createElement('div')
    container.className = `editor-block editor-block-${this.item.block.type}`
    const block = this.item.block
    if (block.type === 'beat') return renderBeat(container, this.item, this.beatState ?? 'pending', this.readOnly, this.edit, this.beatAction)
    if (block.type === 'image') return renderImage(container, this.item, this.bookId, this.readOnly, this.edit)
    const label = document.createElement('small')
    label.textContent = 'Private comment · excluded from AI and read aloud'
    container.append(label)
    const text = document.createElement('p'); text.textContent = block.text || 'Empty comment'; container.append(text)
    if (!this.readOnly) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = `Edit ${block.type}`
      button.onclick = () => this.edit(this.item); container.append(button)
    }
    return container
  }
  destroy(dom: HTMLElement) { if (dom.dataset.objectUrl) URL.revokeObjectURL(dom.dataset.objectUrl) }
  ignoreEvent() { return true }
}
export function editorBlockPreview(bookId: string, edit: (item: LocatedBlock) => void, readOnly: boolean, showBeats = true, beatAction: BeatAction = () => {}) {
  const build = (source: string) => {
    const blocks = documentBlocks(source)
    const markers = passageMarkers(source)
    const states = showBeats ? beatStates(source, blocks, markers) : undefined
    return Decoration.set([
      ...blocks.map(item => {
        if (item.block.type === 'beat' && !showBeats) return Decoration.replace({}).range(item.from, item.to)
        const widget = new BlockWidget(item, bookId, edit, readOnly, beatAction, states?.get(item.block.id))
        return Decoration.replace({ block: true, widget }).range(item.from, item.to)
      }),
      ...markers.map(marker => Decoration.replace({}).range(marker.from, marker.to)),
    ], true)
  }
  return StateField.define({
    create: (state) => build(state.doc.toString()),
    update: (value, transaction) => transaction.docChanged ? build(transaction.state.doc.toString()) : value,
    provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
  })
}
