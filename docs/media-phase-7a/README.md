# NovelAI character prompts

In **Media → Create**, select a NovelAI V4.5 or V5 favorite. Use **Prompt** for the scene, style and subject count. A single prompt still works on its own. For individual descriptions, choose **Character prompts**.

| Choose a Look | Edit the cast | Check Final prompt |
| --- | --- | --- |
| <img src="studio.jpg" width="220" alt="Mara's Winter Look with three inherited or selected visual traits in text-only mode"> | <img src="cards.jpg" width="220" alt="Two ordered character cards with the manual positive and negative prompts expanded"> | <img src="preview.jpg" width="220" alt="A base prompt and two independent pairs of character prompts"> |

- **Add manually** works in the Library and in Books. In a Book, **From Studio** uses the Codex visual identity and selected Look. Choose **Consistency & references**, check the included details and apply to the draft. Saved artwork stays in Studio. For Book stills, [use the style text only or skip the style](../media-phase-8c/README.md). Explicit references still require removal or a compatible model.
- Expand a card to edit its positive prompt or add details to avoid. An edit replaces the Studio wording for this draft. **Use Studio text** restores inheritance. If the underlying details change, review any edited wording. An unavailable Look requires a new selection or removal of the character.
- Move cards with the arrows. Keep the list in the approximate reading order of the scene. With cards active, remove any pipe separators from the prompts. The selected characters' Codex biographies are excluded from the scene description.
- **Auto placement** leaves composition to NovelAI. Choose **Custom**, select a character, then tap the preview or use arrow keys. Coordinates run from the top left. Positions are guidance and results may vary.

| V4.5 · up to six | V5 · up to 22 |
| --- | --- |
| <img src="grid.jpg" width="240" alt="Two markers centered on cells of the five-by-five grid"> | <img src="positions.jpg" width="240" alt="Two markers at freely selected locations in a square frame"> |

Switching to V4.5 preserves the V5 controls. Resolve incompatible positions with **Edit positions → Snap all to V4.5 grid** or **Auto placement**. Remove any extra cards or return to V5. Other providers use their usual Studio text and references. NovelAI-only edits stay in the draft.

**Final prompt** shows the base text, each ordered positive and negative caption and an expandable copy of the exact prompt JSON. Only **Generate image** submits a single request. Activity retries use the original approved captions even if the draft or Look has changed. Check the allowance and the provider's history before retrying.

See NovelAI's [multi-character guide](https://docs.novelai.net/en/image/multiplecharacters/) and [image API](https://image.novelai.net/docs/). Screenshots use disposable Book data and intercepted provider responses in mobile Chromium emulation. The V5 free-placement view precedes snapping to the grid. No live image generation was used.
