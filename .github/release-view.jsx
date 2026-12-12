import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/literata'
import './src/app/Workspace'
import Timeline from './src/features/character-timeline/CharacterTimeline'
import Voice from './src/features/character-voice/CharacterVoiceSheet'
import RelationshipMap from './src/features/relationship-map/RelationshipMap'
import * as p from './src/data/persistence'
import {initialAiSettings} from './src/shared/ai/ai-settings'
import {applyUiSettings, defaultUiSettings} from './src/features/settings/ui-settings'
import './src/app/styles.css'
import './src/shared/ui/density.css'
import './src/shared/ui/button-interactions.css'
import './src/features/chat/chat-composer-fix.css'
import './src/features/chat/chat-model-picker-shape.css'
import './src/features/settings/settings-scope.css'
import './src/features/settings/ui-settings.css'
import './src/shared/ui/mobile-control-hardening.css'
import './src/features/settings/ai-settings-ux.css'
import './src/shared/ui/generation-actions.css'
import './src/features/settings/theme-accents.css'
import './src/features/chat/composer.css'
import './src/features/editor/manuscript-focus.css'
window.setPalette = width => applyUiSettings({ ...defaultUiSettings, activeThemeId: [360,390,1280].includes(width) ? 'warm-paper' : 'very-dark',
  editor: {...defaultUiSettings.editor, fontSize:26}, inputs:{...defaultUiSettings.inputs,fontSize:21} })
window.prepareFixture = async () => {
  const { book, scene } = await p.createBook(initialAiSettings,'Вчерашний берег / The shore')
  const hero = await p.createCodexEntry(book.id,'Александра-Екатерина Северная / Aleksandra North')
  const other = await p.createCodexEntry(book.id,'Антон')
  const edge = await p.createCodexDependency(book.id,hero.id,other.id,'Childhood friend · Подруга детства',{includeWithSource:false,color:'#928ad6'})
  const source = '«Я вернусь к рассвету.»'
  await p.saveDocumentContent(scene.id,source)
  await p.saveOutlinePlan(book.id,scene.id,{planCharacterIds:[hero.id]})
  const snapshot = { editorId:'fixture',revision:1,document:source,text:source,from:0,to:source.length }
  const editor = {current:{captureSelection:()=>snapshot,markVoiceDialogue:()=>{}}}
  const noop = () => {}
  const root = createRoot(document.querySelector('#root'))
  window.disposeFixture = async () => { window.disposeFixture=undefined; root.unmount(); (await p.database()).close() }
  window.showView = view => root.render(view === 'timeline' ? <Timeline request={{bookId:book.id,entryId:hero.id,currentSceneId:scene.id}} onClose={noop}/> :
    view === 'voice' ? <Voice capture={{snapshot,document:scene,bookId:book.id}} editor={editor} source={source} isCurrent={()=>true} close={noop}
      loadSpeakers={async()=>({speakers:[hero],sceneCharacterIds:[hero.id]})}
      analyze={async(_capture,_lines,_signal,receive)=>{const results=[{explanation:'Her promise sounds unusually formal here.',alternative:'Вернусь к рассвету.'}];receive(0,results);return results}}/> :
      <RelationshipMap key={view} owner={book} bookId={book.id} entries={[hero,other]} dependencies={[edge]} activeId={hero.id} onOpen={noop} onClose={noop}/>)
}
