# Visual Novel illustration references

**[Issue #576](https://github.com/goodjobwebdev-blip/novel-app-prototype/issues/576) · [Codex setup](CODEX_ILLUSTRATIONS.md#visual-references) · [Live turn protocol](VISUAL_NOVEL_TURN_PROTOCOL.md#v2-example)**

To use dedicated artwork, star a default **Character sheet** or **Environment** in the Codex. Choose a model that accepts image inputs and enable the corresponding preference in **Visual references**. Each preference starts off. You can try it on one revealed illustration through **Scene gallery → Regenerate image** without enabling automatic illustrations.

## What the author wants

Alice stands up in a crowded café. Her face should still look like Alice, the cup she just put down should stay on the table, and the café should keep its distinctive windows. A single portrait supplies only part of that information.

Keep the existing priority order. A **Character sheet** can take the place of Alice’s cover. An **Environment** image can take the place of the café cover. The **previous illustration** keeps its own place between them, even when both dedicated images exist. Adding a sheet never consumes a second input for the same character.

## A scene in practice

The author stars a Character sheet for Alice and an Environment image for the café. Bob and the street each have a cover and no dedicated reference. Both preferences are on, the model accepts three inputs, and each earlier shot has finished.

| Shot in story order | First input | Second input | Third input |
| --- | --- | --- | --- |
| 1. Alice sits by the window | Alice’s sheet | Café environment | — |
| 2. Alice stands up | Alice’s sheet | Shot 1 | Café environment |
| 3. Alice speaks as the camera turns to Bob | Bob’s cover | Shot 2 | Café environment |
| 4. The narrator shows the whole café | Café environment | Shot 3 | — |
| 5. Alice steps into the street and the location changes | Alice’s sheet | Street cover | — |

Shot 3 uses Bob because the shot on Alice’s line names him as the focus. Alice’s presence alone does not attach her sheet. Shot 4 uses the café once, at the higher priority. Shot 5 starts a new sequence even if the previous shot finished just in time.

## Author controls

Find **Visual references** in the Visual Novel profile beside the illustration settings, or expand the same section in Play settings. You can change these preferences with automatic illustrations off. In a finished live scene, Play settings still offers the reference controls for manual regeneration.

| Control | Default | Effect |
| --- | --- | --- |
| Use focused entry references | On | Consider the resolved subject first, including its existing cover or discovery picture. |
| Prefer character sheets when available | Off | For a focused Character present in the scene, try the default Character sheet before its cover. |
| Include previous illustration | On | Always consider the latest eligible earlier illustration at this location, regardless of subject. |
| Include current location reference | On | Consider the Place as setting after the previous illustration. |
| Prefer location environment references when available | Off | Try the default Environment before the Place cover, whether the Place is subject or setting. |

The three **On** defaults preserve the current candidate order. The two **Off** defaults prevent the app from sending dedicated Codex artwork to the image provider until the author opts in. Older profiles, including imported profiles, use these defaults for any missing fields. The separate **Illustrate new turns automatically** switch starts off for new profiles. Changing a reference preference never starts a job.

Each inclusion switch governs a role. If the current Place is also the focus, turning off the setting role still allows it as the subject. Turning off focus still allows it in the setting role. With both off, neither role supplies the Place. A preference can only change the choice within an enabled role.

In Play settings, editing a shared profile defaults to **This Book only**. The first change makes a private copy. Check the number of linked Books and Worlds before choosing **All linked Books** for an edit. Both settings surfaces read the same saved profile. Each Book uses the model configured in its Images profile.

Play settings shows the active model and its input limit. For example, with two inputs the subject and previous illustration take priority over the location. Selected images go to the configured image provider. Generating a picture may cost credits.

## How to choose the inputs

### 1. Resolve the shot in story order

The [v2 turn protocol](VISUAL_NOVEL_TURN_PROTOCOL.md#mapping-into-the-engine) separates the player's contribution from the world's reaction. Only a world element can request a picture. For shot 3, assume the player chooses **Do** and then **Say**. Alice and Bob are both present. The model could return the following turn.

```json
{
  "schemaVersion": 2,
  "playerResponse": [
    { "speaker": "narrator", "text": "You glance toward the door." },
    { "speaker": "player", "text": "Alice, look." }
  ],
  "elements": [
    {
      "speaker": "alice",
      "text": "You came back.",
      "shot": {
        "focus": "bob",
        "direction": "Bob pauses in the café doorway, rain dripping from his coat."
      }
    }
  ]
}
```

The two player lines keep shot 2 on screen. Alice’s reaction is stored at index 2, the third line. The adapter has already counted the player lines. Use that saved index for planning, revealing and regenerating shot 3. Legacy v1 turns keep their existing indexes. Neither **Guide** text, suggested replies nor unsent drafts are added to the image prompt. One-time instructions in **Regenerate image** apply only to that picture.

Apply changes at the element before resolving its location and cast. An explicit focus wins. If omitted, use the speaker during dialogue or the current location during narration. No shot means hold the picture. Keep the existing illustration frequency cap. No new shot type or file identifier is needed in the assistant response.

Resolve aliases to the saved entry or scene-local identity. Never match names in prose. Check that the focused Character is present at that element. An absent character mentioned in a letter cannot trigger a sheet upload. Keep the existing cover and discovery rules for other eligible subjects.

### 2. Build the ordered list

| Rank | Role | Selection |
| --- | --- | --- |
| 1 | Focus | For a qualifying Character, try the default **Character sheet**. For a Place, try the default **Environment**. Respect the two preferences. Otherwise use the existing entry image rules. |
| 2 | Continuity | Use the most recent completed picture available on the selected path since the last location change. |
| 3 | Setting | Resolve the current Place using the same Environment preference and fallback as a focused Place. Skip an entry already supplied as focus. |

Use the built-in slot IDs `lore-character:character-sheet` and `lore-place:environment`. Select only the starred default belonging to that entry and owner. Ignore similarly named custom slots, unrelated variations and old slots left after a type change. Faces, outfits, maps and floor plans are outside this selection.

If the preferred image is missing or unusable, try the entry’s primary illustration. Preserve existing discovery handling when there is no cover, including the first suitable picture for a scene-local character or place and eligible private pictures from earlier published discoveries. If no eligible image exists, leave the role empty. Never search the general Gallery for a substitute.

Check current Book and linked World access before reading artwork. Skip hidden, archived or inaccessible entries. A stale ID cannot authorize a different owner’s file. Keep the existing checks on private assets and published discoveries.

### 3. Apply the model limit

Discard unavailable images and duplicates before counting inputs. Keep the first occurrence of an asset. Fill free positions in priority order, so a missing subject never reserves an empty position.

| Supported inputs | All three available | No usable focus image |
| --- | --- | --- |
| 0 | Text only | Text only |
| 1 | Focus | Previous |
| 2 | Focus, previous | Previous, location |
| 3 or more | Focus, previous, location | Previous, location |

When the previous picture is unavailable or disabled, the location moves up. With only one input a valid subject takes precedence over continuity. Explain that limit in Play settings so the author can disable focus to prioritize the previous shot.

Use the approved illustration model and size. With one or more accepted sources, use image-to-image. With none, use text-to-image if supported. Show when a text-to-image model cannot accept references. If the selected model cannot run the required task, explain which setting to change and keep reading available. Never switch providers or start a second paid attempt automatically.

## Continuity and regeneration

**Automatic illustrations.** Keep the current parallel generation behavior. For every eligible shot, consider the latest completed picture available when planning the request. Skip pictures that are still rendering. Two shots planned together may therefore share the same earlier picture. If the immediately preceding job failed, an earlier completed picture at the same location remains eligible. Reading continues while jobs run.

**Changing locations.** Clear the previous picture whenever the location identity changes, including entering or leaving an unknown location. A return to the café after visiting the street begins a new sequence. A different speaker, pose or camera angle alone keeps continuity. Exclude future shots, discarded branches and other drafts from the previous-picture search.

**Scene gallery.** On **Regenerate image**, reconstruct the target’s focus, cast and location at that point in the saved story. Apply the current profile and the latest default images. For shot 3, the latest possible previous picture is shot 2, even if the reader has reached shot 5. Exclude the image being replaced. Review the model, size, ordered reference list and cost warning before submission. If a selected file changes, cancel and reopen **Regenerate image** to review the new selection. Keep one-time directions scoped to that attempt. On failure retain the original. On success leave later shots and independent Gallery copies untouched.

**Existing jobs.** Capture the final sources with the submitted job. Changing a default affects future requests, including explicit regeneration. It leaves queued and completed pictures intact. Opening a draft, advancing a line, browsing the gallery, changing a setting or restoring a backup must never initiate generation. Recheck the active path and model approval before enqueueing.

## What the image model receives

Keep the author’s image prompt template, shot direction, pose, expression, time and setting. When no dedicated slot is used, preserve the current prompt. When a sheet or Environment image is attached, add guidance describing only the images actually sent, in their final order. For shot 2, the added guidance could read as follows.

> Draw one scene. Use image 1 for Alice’s face, hair and proportions. Show her standing up in the requested pose. Omit the sheet’s panels, labels and alternate views. Use image 2 to keep the cup and furniture in place. Use image 3 for the café’s windows and architecture.

If a role drops out, renumber the remaining images and remove its instructions. A previous frame can guide composition without forcing an earlier character to appear again. Respect explicit changes in the new direction, such as a removed coat.

For a Character sheet or Environment, the app redraws the full image with its correct orientation and strips embedded file metadata. It fits the copy to a maximum of 1,600 pixels on the longest edge without upscaling. The original Codex file stays unchanged. Send only the needed image pixels and prompt to the approved image provider. Exclude reference filenames, tags, descriptions and database IDs from the provider prompt. Keep those details and image bytes out of the storytelling model’s history. Do not copy reference artwork into the Book’s Gallery or the transcript.

## Implementation and review

Use one selection path for automatic jobs and explicit regeneration. The [shot planner](../src/features/visual-novel/media/shots.ts) retains the role and identity of each candidate. The [illustration queue](../src/features/visual-novel/media/queue.ts) resolves artwork, applies the model limit and builds the final prompt. The [Codex slot definitions](../src/features/codex/visual-references.ts) supply the lookup keys. The [profile schema](../src/features/settings/visual-novel-profile-schema.ts) validates the [reference preferences and defaults](../src/features/settings/illustration-references.ts).

<a id="acceptance-checks-for-a-future-implementation"></a>

### Acceptance checks

Use these regression checks for the initial implementation and subsequent changes to the turn protocol.

- Load an existing profile with no new fields. Compare the selected sources and prompt with the current app. The illustration queue should skip dedicated slots.
- Reproduce the five café shots. Repeat with one and two inputs, with the previous illustration switched off and with a location change on the shot’s own line.
- Switch the default sheet, then remove the last sheet. Verify that the next request follows the new default, then the cover. Repeat for Environment. Neither action should change the cover itself.
- Test an explicit listener focus, implicit speaker focus, narrator focus and a character absent from the scene. Verify the actual uploaded sources and the corresponding prompt instructions.
- Submit Do followed by Say. Verify the first eligible picture starts at index 2. Regenerate the reaction and check that the locked player lines never request an illustration.
- Exercise a shared World entry, a hidden entry, a stale slot and a local discovery. Confirm that another Book’s private files and sibling drafts never supply inputs.
- Test a pending or failed predecessor, a model limited to text-to-image and a model that requires input images when none are available. Confirm that reading remains available and that each user action starts at most one job per eligible shot.
- Regenerate an earlier revealed shot after changing locations and defaults. Check success, failure and reopening. Existing copies, later shots and reading position must survive.
- Change a shared profile for one Book, then for all linked Books. Check the other Book’s effective settings and verify that neither edit submits a request.

## Options still open

These extensions need a separate decision before implementation.

| Option | Proposed behavior | Trade-off |
| --- | --- | --- |
| Sequential generation | Wait for the preceding eligible shot at the same location. On failure, continue with the latest successful one. Keep reading independent. | Stronger continuity within one turn, with a longer wait for later images. |
| Interior and exterior views | When the shot explicitly identifies a view, try **Interior** or **Exterior**, then **Environment**, then the cover. | Requires a reliable view signal. The initial design avoids guessing from prose. |
| Other present characters | With separate consent, append additional default sheets after the first three roles, in cast order and within the model limit. | More reference uploads and possible confusion about who is visible. Presence alone currently supplies no additional sheet. |
| Separate character model | Allow an approved image-to-image model for character shots while keeping the general illustration model for other shots. | Requires separate model, size and cost review in each Book. |
