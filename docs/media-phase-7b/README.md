# NovelAI scene enhancement

In **Media → Create** or the chat generation tool, describe one moment in English or Russian. Include the details that matter, such as who looks where, what must stay out of frame, the medium and any exact words a sign should display. Both NovelAI presets ask the Support text model for an English base prompt. They keep requested lettering in its original language.

| Automatic choice | Guidance | Review |
| --- | --- | --- |
| <img src="settings.jpg" width="220" alt="V5 automatic preset, summary and editable copy action"> | <img src="guidance.jpg" width="220" alt="Russian scene with Cinematic guidance selected"> | <img src="review.jpg" width="220" alt="English V5 suggestion preserving the scarf weight and sign"> |

## Choose a preset

Under **AI → Media → Images**, expand a favorite and open **Prompt enhancement**. **Automatic** follows the provider and model ID even if you rename the favorite. Each family shares one preset across its two variants. The model description in the request identifies the variant.

| Selected model | Automatic instructions | Reason |
| --- | --- | --- |
| NovelAI V4.5 Full or Curated | Use compact English tags and short prose for relationships that tags leave ambiguous. | About 512 T5 tokens are shared across base and character prompts. Unicode support is limited. |
| NovelAI V5 Full or Curated | Combine a few precise tags with connected sentences for staging, expression and action. | V5 understands more natural language. Its base prompt budget is roughly 1,471 effective tokens for Full and 703 for Curated. |
| Other image models | Standard | General composition and clarity. |
| Video | Always Standard | Image overrides do not apply. |

**View instructions** shows the full wording. Select a specific built-in, including Standard, to override Automatic. **Make editable copy** creates an independent snapshot. Name it, edit it, and choose **Save profile**. Other favorites in this image profile can use it. Later edits to that copy affect every linked favorite and book. **Reset to automatic** unlinks only this favorite. A custom preset previously named or identified as NovelAI V5 keeps its instructions and links under a distinct name or ID.

## Refine the scene

Open **Guidance** and pick a focus. Portrait emphasizes gaze and features. Full body keeps the entire pose visible. Emotion draws on posture and expression. Environment emphasizes depth and atmosphere. Cinematic frames the action with light. Visual novel keeps important details above the dialogue area without adding interface elements. Combine compatible choices and edit the resulting lines. Tap again to remove an unchanged line. The guidance stays with the draft.

Only **Enhance** requests a suggestion. Support receives the preset instructions, editable prompt, guidance, task, model alias and capability description. History, images, separately configured characters, style context and the negative prompt stay out of this request. Any facts already typed into the prompt stay in scope.

Compare **Original** with **Suggested**. Check names, poses, exclusions, left and right, words and emphasis. A notice flags changes to a final `Text:` block or missing common bracketed or numeric weights in the two built-ins. It cannot check every nested expression, quoted phrase or character fact. Edit the suggestion, then **Apply**, or **Cancel** to keep the draft. **Undo** restores the preceding wording. **History** retains up to ten earlier versions. Editing during a request or switching models invalidates an outstanding suggestion. Generation is a separate action.

| V4.5 on a 320 px screen | After deliberately removing a weight in review |
| --- | --- |
| <img src="v45.jpg" width="212" alt="V4.5 with Environment guidance on a narrow phone"> | <img src="weight-review.jpg" width="212" alt="Nonblocking notice about a changed numeric weight"> |

## Before and after

These are illustrative target responses. Screenshots use a simulated Support response. No live generation was used.

**V4.5 Full · Environment**

> Empty pier at dawn. Ink wash, low angle, [mist]. A 1.3::red boat:: below the pier. No people.

```text
no humans, pier, dawn, from below, ink wash, [mist], 1.3::red boat::. The boat sits below the empty pier.
```

**V4.5 Curated · Full body**

> Мира, 62 года, в полный рост. Трость в левой руке, видны чёрные сапоги. Рисунок тушью. -1::hat::

```text
1girl, solo, full body, older woman, black boots, ink drawing, -1::hat::. Mira is 62 and holds a cane in her left hand. Both boots are in frame.
```

**V5 Full · Cinematic**

> Аня одна на перроне слева. Сжимает {{blue scarf}}, смотрит на часы справа. Акварель, сумерки. Табличка «Last Train».

```text
1girl, solo, wide shot, train platform, dusk, watercolor, text, english text. Anya stands on the left of the otherwise empty platform. She grips her {{blue scarf}} and looks toward the clock on the right. Lettering on the platform sign. Text: Last Train
```

**V5 Curated · Visual novel and Emotion**

> Two sisters at a kitchen table, seen from the side. The older one on the right reaches across. Her sister looks down, hiding her relief. Muted gouache.

```text
2girls, visual novel cg, side view, muted gouache. Two sisters sit across a kitchen table. The older sister on the right reaches toward the younger one, who lowers her gaze in quiet relief. Keep the gesture above the open lower edge.
```

## Why the instructions differ

- NovelAI's [models](https://docs.novelai.net/en/image/models/) describe a broader training set for Full and a more focused one for Curated. The budgets above guide brevity. Arc does not count NovelAI tokens here.
- [Tagging](https://docs.novelai.net/en/image/tags/) and [composition](https://docs.novelai.net/en/image/multiplecharacters/) support subject counts and scene direction in the base prompt. V5 adds dedicated visual novel and complexity tags. The presets avoid guessing identities or inventing character blocks.
- [Emphasis](https://docs.novelai.net/en/image/strengthening-weakening/) supports braces, brackets and numeric spans, including negative values in both families. Explicit negative weights belong to the writer's composition. [Undesired Content](https://docs.novelai.net/en/image/undesiredcontent/) has a separate field.
- NovelAI's [quality tag presets](https://docs.novelai.net/en/image/qualitytags/) vary by model and can discourage lettering. The enhancer does not insert those lists or change generation settings.
- [Text rendering](https://docs.novelai.net/en/image/textrendering/) calls for exact lettering at the very end. Use a blank line between inscriptions. V4.5 supports English lettering only. V5 supports several languages, but spelling and Cyrillic rendering are not guaranteed. Check **Final prompt** before generating. In Media, [Final prompt](../media-phase-8c/README.md) places preset, context and style instructions before the lettering block.
