# Character Studio · Phase 6A–6C

Character Studio pairs an existing Codex character with a set of appearances in the current Book. Start with a short description or a picture. Choose a Look, check the references, then open the usual Create screen. **Generate** is still the decision to submit. A preset, a change to the Codex or a scene change never queues artwork.

## Find a character

Open **Character Studio** in a Book's Character entry, or use the people icon in Book Media. In Create, tap **Characters** to add someone to the current draft. Expanding a character in **Codex artwork** also offers Studio before selecting individual pictures. The standalone Library has no Book owner and no Studio button. For shared entries, start in a linked Book.

| Codex entry | Search and Book or World labels | Starting without artwork |
| --- | --- | --- |
| <img src="entry.jpg" width="208" alt="Codex entry"> | <img src="picker.jpg" width="208" alt="Search and Book or World labels"> | <img src="empty.jpg" width="208" alt="Starting without artwork"> |

The picker searches the available cast, brings scene matches forward when supplied, and shows up to 24 portraits initially. **Show more** expands the list. **New Codex character** creates a real Book entry through the existing Codex service. Hidden, archived and private player entries are excluded.

## Establish a Look

| Overview and Look selector | Visual identity | Reference management |
| --- | --- | --- |
| <img src="overview.jpg" width="208" alt="Overview and Look selector"> | <img src="identity.jpg" width="208" alt="Visual identity"> | <img src="references.jpg" width="208" alt="Reference management"> |

- **Visual identity** saves optional appearance text and physical details on the Codex entry. Editing a shared identity or shared images can affect other Books. Studio asks for confirmation on shared edits.
- **Suggest from Codex** opens a reviewable excerpt, using resolved Codex text at the selected scene where applicable. Trim private information before pressing **Send excerpt for suggestion**. This separate Support model request may cost money. A suggestion must be applied in the editor and saved explicitly. Image generation does not fetch the character's biography.
- **References** reuses the Codex illustration and slot editors. Inspect, upload, copy a Gallery still, set a slot default, edit tags or manage custom slots there. Tapping the large Studio portrait opens the existing full-screen viewer.
- Use **+** beside the Look name to create one, or **Duplicate** to start with the selected appearance. Change its name, clothing, hairstyle, temporary condition or other traits. An untouched trait inherits the current identity. An explicit empty override suppresses it. **Restore inheritance** removes that override.
- A Look preview, Look reference IDs, slot defaults, primary illustration, favorites and version covers are independent choices. Deleting a Look removes its associations and leaves all underlying pictures alone. Resolve a missing Look in Create by choosing a replacement or Base. Remove broken links or pick a new preview before saving an edited Look.

| Winter clothing and hairstyle | From a scene onward | Earlier scene defaults to Everyday |
| --- | --- | --- |
| <img src="look.jpg" width="208" alt="Winter clothing and hairstyle"> | <img src="timeline.jpg" width="208" alt="From a scene onward"> | <img src="earlier.jpg" width="208" alt="Earlier scene defaults to Everyday"> |

## Story order and ownership

The character owns one identity and its existing Codex images. The Book owns the Looks, preferred Look and timeline links, including when a character belongs to a World. Two linked novels can therefore use different appearances. Studio checks the active Book, character ownership and availability again during writes. A detached or hidden World character becomes unavailable. Reattach or restore the entry, or remove it from the draft.

Looks use the ordered manuscript outline and the Codex visibility cutoff. Scene IDs survive renames and reordering. Draft IDs are interpreted inside their scene. Visual Novel drafts are excluded. When several candidates exist, resolution proceeds in this order.

1. An explicit eligible selection for this generation, including Base.
2. An exact alternate or main draft assignment.
3. An assignment for the current scene across drafts.
4. The latest eligible **From a scene onward** assignment.
5. The preferred unscheduled Look for this Book, then Base.

A tie at the winning level requires an explicit choice. Changing the destination asks the resolver for a fresh suggestion. Applying it pins the reviewed selection to the draft. A removed or ineligible selection blocks generation until reviewed. A missing anchor cannot supply a scene suggestion or become a default. Repair it from Studio without a scene when visible. Assign flashbacks explicitly. Standalone Studio is an authoring view of available Looks. Use scene context to restrict a request to a specific point in the story.

| Later scene suggests Injured | Phase 5 shortcuts | Consistency and reference approval |
| --- | --- | --- |
| <img src="later.jpg" width="208" alt="Later scene suggests Injured"> | <img src="shortcut.jpg" width="208" alt="Phase 5 shortcuts"> | <img src="controls.jpg" width="208" alt="Consistency and reference approval"> |

## Prepare and approve a request

Portrait, full body, turnaround, expression sheet, outfit variation, cinematic scene and animated portrait use the Phase 5 definitions. A shortcut parks the current work in **Other drafts**. The Characters row in Create edits the active draft in place. The writer's prompt stays above the optional controls.

- Use a quick configuration or expand individual traits. Flexible adds no consistency instruction. Preserve requests a stable trait. Change asks for variation and leaves the old structured value out. Review free-form wording for conflicts. These are instructions to the model. Identity matching and separation of characters depend on the provider.
- The proposal favors Face and Character sheet for portraits, Full body and outfit for figure views, and identity pictures for outfit changes. Look-specific choices take priority over defaults. Pictures reserved for other appearances are excluded from automatic suggestions. Use Scene context or Codex for location artwork and Art direction for style stills.
- Inspect and change the numbered proposal. Existing manual inputs retain their order. The capacity hint accounts for other inputs and style images. When space runs out, remove pictures, adjust style for this draft, choose a larger model or use text for a character. Animated portraits use one starting frame. Studio video retains the style text and excludes style stills.
- Each character has its own Look, omitted traits and consistency instructions. Final prompt numbers the inputs by character and role. A selected character's structured description supersedes the same entry's selected scene biography. The submitted prompt combines editable text, preset, resolved character sections, other approved scene context and one art direction block. Enhance receives the editable prompt and guidance separately from these additions.
- The final preview and queue use the same composed specification. Before insertion, the queue rechecks current appearance text and original source ownership and revisions. Each approved job keeps the submitted wording and approved input bytes. Retries use this snapshot. Reusing Studio settings starts from the original author text and asks for fresh character and reference choices.

| Create with a character | Final portrait request | Independent cast controls |
| --- | --- | --- |
| <img src="create.jpg" width="208" alt="Create with a character"> | <img src="preview.jpg" width="208" alt="Final portrait request"> | <img src="multiple.jpg" width="208" alt="Independent cast controls"> |

## Keep and use the results

Compare alternatives in Review. Keep the ones you want, then open their Gallery actions. **Save to Look** links a kept Book still to an existing or new appearance. Optionally use it as the preview. **Use in Codex** makes a separate copy for a reference slot or primary illustration. A variation or animation starts with the selected still and parks an earlier character setup. Batch membership and version lineage stay independent of Look links.

| Two characters and four inputs | Compare batch outputs | Link a kept still to Winter |
| --- | --- | --- |
| <img src="pair.jpg" width="208" alt="Two characters and four inputs"> | <img src="compare.jpg" width="208" alt="Compare batch outputs"> | <img src="save.jpg" width="208" alt="Link a kept still to Winter"> |

## Storage and compatibility

- Optional `visualIdentity` fields live on Codex entities. `MediaCatalog.wardrobes` holds Book-scoped records keyed by character ID. Each Look has a stable ID, sparse overrides, optional story anchor, preview and reference or Gallery IDs. Looks store no image bytes. No IndexedDB version change, rebuild or backfill is required.
- Generation selections use the existing device draft and parking records. Visual data is resolved again for editable drafts. The Gallery keeps the original request, composition boundaries and a Studio provenance flag. Secrets, profile credentials, unfinished editor state and local generation drafts stay outside the Studio archive data.
- Book media format 3 extends the previous catalog. Earlier compatible archives still decode, and the sync comparison recognizes prior hashes. A downgrade that would drop Looks or identity data triggers loss protection. World replacement guards against a missing identity for an existing entry.
- Independent Book restore remaps character, Look, preferred, scene, variation, illustration and kept-still IDs. The draft ID stays scoped to its remapped scene. A linked World snapshot receives independent local character and image IDs. Invalid picture links are dropped, and orphan anchors stay unplaced. Backups preserve the distinction between shared originals and independent copies.
- The implementation is in [studio](../../src/features/studio/), with queue, composer and catalog integration in [images](../../src/features/images/). Existing [Visual Novel reference selection](../VISUAL_NOVEL_ILLUSTRATION_REFERENCES.md) and automatic generation remain separate.

## Verification notes

Browser work used disposable Chromium data, local artwork fixtures and intercepted provider responses. No billable calls were made. The screenshots are emulation captures. Some show earlier steps before the identity was updated or the second portrait was kept.

**The Glass Meridian** used two chapters, three scenes, an alternate draft, World-owned Mara Venn, Book-owned Ivo Hale, face, sheet, outfit and location pictures and Book art direction. Everyday was duplicated for Winter expedition. Injured started at First light. The departure excluded Injured, First light suggested it, and Winter could be selected manually. Four intercepted portrait requests each matched Final prompt and carried three approved pictures. Two results were compared and kept. One was linked to Winter, the other copied to a Face slot. The flow also exercised an outfit variation and one-frame animation. The two-character passage used Mara's inputs 1–2 and Ivo's 3–4. A base eye-color edit propagated through Winter while the coat remained. Deleting a duplicate preserved the art. An independent binary export and restore retained two kept stills, eight slot pictures, two covers, Look links and art direction. Removing a selected outfit picture blocked Generate until recovery.

[Guarded regressions](../../tests/character-studio.test.mjs) cover inheritance, scene order, alternate drafts, ties, hidden and archived entries, shared ownership, import remapping, downgrade warnings, provider limits, prompt composition, four-output approval replay, interruption, stale selections, transaction rollback and deletion. The local focused command stopped at the systemd user bus guard. The existing [guarded frontend workflow](../../.github/workflows/tests.yml) runs the full suite including the focused files. See the pull request for run links and the final totals. Production build passed with a Vite chunk-size warning.

### Browser measurements

Median milliseconds across five repeated runs per disposable Book in headless Chromium on the development host. Each Book had 300 scenes, 500 kept Gallery records, three Looks per character, one cover and three reference slots per character. The same small 480 × 600 fixtures were reused. These are in-page data and image preparation timings. They exclude React paint, provider latency, cold startup and physical phone performance.

| Characters | Picker data and first page of covers | Character, outline, references and linked still | Resolve Winter and propose inputs | Prepare three sources and draft |
| --- | --- | --- | --- | --- |
| 10 | 32.2 | 42.3 | 0.2 | 80.5 |
| 50 | 41.2 | 42.5 | 0.2 | 77.7 |
| 200 | 58.7 | 55.3 | 0.1 | 74.7 |

The picker reads covers in bulk for the displayed page. It renders lazy thumbnails. The overview loads only the selected entry's slots and eligible linked stills. Full image preparation happens on selection. Blob URLs are released by the existing image hooks when inputs change or components unmount. Large original photographs and sustained device memory pressure still need device checks.

### Viewports

| 320 × 568 | 360 × 650, enlarged input text | 430 × 932 |
| --- | --- | --- |
| <img src="narrow.jpg" width="208" alt="320 × 568"> | <img src="long.jpg" width="208" alt="360 × 650, enlarged input text"> | <img src="large.jpg" width="208" alt="430 × 932"> |

The walkthrough above uses 390 × 844. Additional captures show [360 × 420 with reduced height](reduced.jpg), [844 × 390 landscape](landscape.jpg), [768 × 1024 tablet](tablet.jpg) and [1280 × 800 desktop](desktop.jpg). The narrow checks used Warm Paper with 19 px input text. The main walkthrough used Very Dark. Reference sizing and wrapping were adjusted after inspection.

### Remaining checks and later phases

On iOS Safari and Android Chrome check the real keyboard, safe areas, Back gesture, large system fonts, screen readers, file and camera pickers, large-photo decoding, background resume and a low-storage device. Live provider fidelity, live Support output and multi-device cloud transfer were outside this simulated pass.

For 6D, consider a read-only continuity view that reuses the same resolver and reports missing anchors and pictures. For 6E, evaluate author-selected visual comparisons on existing stills with clear privacy and cost controls. Both remain future work.
