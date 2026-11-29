# Verdandi Writer

A Markdown editor for writing, vocabulary and linguistic research. See [PLAN.md](PLAN.md) for the design and roadmap.

Verdandi is one of three Norn apps: **Urdr Reader** is for reading (highlights from it land in your notes) and **Skuldr Social** for publishing (finished drafts go there as pages or stories).

- `app/`: Electron + React + TypeScript desktop app
- `sidecar/`: Python FastAPI server for AI and GPU work, launched by the app
- `scripts/`: setup and dev helpers
- `docs/FORMAT.md`: the document format (one file per layer, sections as headings), for converting Markdown you already have

## Setup (Windows, PowerShell)

Requires Node.js 22+ and Python 3.11+.

```powershell
.\scripts\setup-sidecar.ps1           # venv + FastAPI + CUDA PyTorch (cu126)
.\scripts\setup-sidecar.ps1 -NoTorch  # skip the ~2.5 GB PyTorch download for now
cd app; npm install                   # also downloads the Electron binary
```

## Run

```powershell
.\scripts\dev.ps1               # the app; it starts and stops the sidecar itself
.\scripts\dev.ps1 -SidecarOnly  # just the sidecar on :8765, printing its token
```

The status bar shows the sidecar state, GPU memory, PyTorch/CUDA and which AI providers have keys. Click it for details, logs and a restart button.

API keys are set in the app under **AI → ⚙ AI settings → Keys** (stored encrypted). Keys already in the environment the app starts from (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) also work; keys saved in the app take precedence.

## Samples

`samples/` is an example workspace (its *Start here* note describes it):

- **Salt and Signal**, a novel in progress as a document folder: twelve chapters with text and four layers (notes, an outline, research and a gallery of images), fields (`status`, `pov`, `tags`) and three saved views.
- **Tidelines**, a cycle of poems with notes.
- **Essays**, *The Night Sky*, *Winter Notebook* and *Field Journal*: one-file documents with `::: notes` blocks, which become document folders when opened.
- **Research**: ordinary Obsidian notes with links, which open read-only.

Opening the samples changes them (one-file documents convert, edits save), so run the app on a copy:

```powershell
.\scripts\dev.ps1 -Samples        # copies samples\ to %LOCALAPPDATA%\Verdandi Writer samples once, and opens it
.\scripts\dev.ps1 -ResetSamples   # the same, from a fresh copy
```

## Documents

A document is a folder that Obsidian can open as part of a vault. Its **main file**, named after the folder, holds the text: frontmatter saying it is a Verdandi document, then the manuscript, with each section under a `##` heading. Every other layer (notes, an outline, research, images) is one file of its own, with the same headings. Each file reads straight through on its own. [docs/FORMAT.md](docs/FORMAT.md) describes the format in full, for converting files by hand or with a script.

```
Eras/
  Eras.md              ← ---  verdandi: document, layers, sections (fields)  ---  then ## The First Era …
  Eras - Notes.md      ← ## The First Era, then its notes …
  .verdandi/           ← saved views (views.yaml), and earlier files if the document was converted
```

**Layers.** Every section of a document has the same layers: its text, plus the layers the main file declares (notes to begin with) and any other `<Document> - <Name>.md` file in its folder. A layer's name can have spaces (`draft 11-21`) and shows as written. Add, rename or delete layers with **Manage layers…** at the bottom of the focus layer dropdown in the header (or **Layers…** in a section's ⋯ menu). A layer's file is made when it first has content, and a section with nothing in a layer has no heading in its file. Renaming a layer renames its file; deleting one that has anything in it asks first, keeps an earlier version in History, and moves its file to the Recycle Bin. A layer's kind (prose, list or gallery) is recorded in the main file. A **gallery** layer shows its images as a grid: **Add images…** (or drop image files on it) copies them into the document's `attachments/` folder and embeds them as `![[name.png]]`. Drag images to reorder them, remove one with its ×, and use **Edit as text** for the Markdown. A **list** layer, chosen as the first layer, reads as one outline of the whole document. Images embedded as `![[name.png]]` show as images in any layer.

The sidebar lists a document folder as one document. Sections are matched across the files by their headings. Renaming a section renames its heading in every file, and its fields follow it. Move a section with **Move up** / **Move down** in its ⋯ menu, or by dragging it in the sidebar. Splitting a section can start from any layer (Ctrl+Alt+S, or **New section from…** in the ⋯ menu): from the text, the paragraphs from the cursor (or the selection) move to the new section; from another layer, the lines from the cursor (or the selection) leave that layer and become a new section after it, with blank text. Merging moves a section's text into the section above. Saving writes only the files whose content changed, and puts each layer file's sections in the main file's order. Files edited in Obsidian are picked up as they change. A heading in a layer file that matches no section is kept in its file and named in a notice; one renamed in a single file is paired with its section when it sits where that section would be. **Fields** (status, tags and so on) are kept under `sections` in the main file's frontmatter. **Show name as a heading** is a field too (`heading: false` when it is off): exports show the name as a heading or leave it out.

**Documents from an earlier Verdandi**, a folder with a file per section, convert to this format when they're opened. Their earlier files are kept in `.verdandi/converted/`.

**Older one-file documents** convert when they're opened. A file that uses notes blocks or section markers (below) becomes a document folder next to where it was: its headings become sections, a lone `#` title above `##` chapters stays the title, and its notes move to a notes file. The original file is kept in the folder's `.verdandi/original/`, and the notice that appears offers **Undo**, which puts the file back. The file then stays a single file for the rest of the session. Any other Markdown file, such as an ordinary Obsidian note, opens **read-only**, with a **Make this a document** button.

The rest of this section describes the one-file format, which is how older documents are written, and how a file whose conversion was undone keeps working. Each `#` heading starts a section (the outline lists them; `##` and deeper stay inside their section), and a section's notes sit under its text in a notes block:

```
# First Light

The text of the section.

::: notes
Working notes, research and fragments for this section.
:::
```

A section can also have a name without a heading: a `<!-- section: The turn -->` line starts it. The name labels the row and the outline but is not part of the text, so exports leave it out. A heading right under such a line belongs to that section.

The document is shown as one column of sections, each showing its **primary** layer, in the middle of the window; the headings set the sections apart, with no lines between them. A section's name is a heading at its level (its `level` field, or its `#` heading), lined up with the text and sized like the text's own headings; its buttons show when the pointer is over it. The **focus layer** dropdown in the header (it shows the layer's name) chooses the primary layer: **Text** puts each section's text first, **Notes** its notes (under the section's heading), and so on for each other layer. A section's other layers open from the button beside its name (it shows how many have something in them): the document slides into the left column, and the section's layers fill the right one, under its name, with a tab for each layer (the empty ones in italics; tabs that don't fit wrap onto another row). Drag the right column's left edge to share the width differently (double-click it to share it evenly); the share is kept with the view. The sidebar and the Words/AI panel resize from their inner edges too. The right column stays in view as the document scrolls; the section whose layers it shows has its name in the accent colour. One section's layers are open at a time, and the tab you chose last opens next time. **Manage layers…** at the bottom of that dropdown adds, renames or deletes layers. The section you are reading keeps its name at the top as you scroll, until the next section's name takes its place; click the name for a list of the sections and choose one to go to it. (A section named by a heading in its own text, as in a file opened read-only, has no name line, so a bar over the rows names it instead.)

**Views.** Each section's ⋯ menu can **open it on its own page** (all its layers one under another, with arrows to the next and previous section), **collapse** it to its name (the arrows beside the name expand it again), or **hide it from this view**. The **Views** menu filters the sections by their fields (frontmatter such as `status: draft` or `tags: [act-1]`, edited with **Fields…** in a section's ⋯ menu or in Obsidian; the file's comments and field order are kept), shows hidden sections again, and saves the view under a name. Saved views are kept in the document's `.verdandi/views.yaml`, so they travel with it; choosing one restores which layers show and how, the filter, and the hidden, collapsed or paged sections. The view a document was last shown with is remembered on this computer.

On a wide window the primary side is on the left and the secondary on the right; on a narrow one (a phone, or a window squeezed by the side panels) they stack, primary on top. A row is as tall as its primary text, and the secondary side scrolls within it. Drag a row's bottom edge to make it taller or shorter (both sides then scroll); double-click the edge to fit the text again. The side panels can be hidden for one section (the eye icon on the first, or the icon at the row's right edge to bring them back) or for the whole document (the columns button in the header, which also resets the per-section choices). Heights and per-section choices are remembered for each file.

Each section has a **⋯ menu** (at the top right of the row): **Rename section**, **Show name as a heading** (switch between a heading in the text and a name only), **Move up** / **Move down**, **Merge into** the section above (its heading becomes a subheading; a name is dropped), **Merge the next section into this**, **New section from this paragraph**, hide or show the other side, fit the height to the text, and **Delete section…** (an earlier version is kept in History). To start a named section at any paragraph, put the cursor in it and press **Ctrl+Alt+S**, then type the name: the new section starts at the line the cursor is on (paragraphs need not be separated by blank lines) and runs to the end of the section. With text selected, only the selected paragraphs become the new section, and the text after them continues as "Name (continued)", so nothing moves. A section is never left with only its heading.

Edits on either side go straight into the file: notes typed for a section without any start a `::: notes` block at its end, and existing blocks stay where they are in the text. A heading or notes markers typed into a side are sorted into rows when you leave it. **Ctrl+Alt+N** moves round a section's text and its other layers, opening them beside it, and the arrow keys move on to the next or previous section at the end of one. Headings inside notes never start a section. Word counts keep the layers apart (the status bar counts the focus layer only: its words, reading time, and how many sections have something in it), exports leave notes out (or export only the notes), AI Analyze ignores them, and **Draft output from notes** drafts the section at the cursor from its notes.

**New document** (folder right-click, or the + on a folder) makes a document folder with one empty section, "Introduction".

## Working in the sidebar

The sidebar shows the workspace folders with their subfolders and documents; click a document to switch to it. **File → Open File…** (Ctrl+O) opens Markdown files, adding their folder to the sidebar; **File → Open Folder…** (Ctrl+Shift+O) adds folders, opening one that is a document. The **View** menu lists the panels and modes with their shortcuts. A workspace folder that is itself a document shows as that document. Starting Verdandi with folders or Markdown files on its command line (or in `VERDANDI_OPEN`, separated by `;`) adds them to the workspace and opens the first document among them; starting it again while it runs does the same in the open window. To reorder, merge or rename sections, use each section's ⋯ menu in the editor.

- **Rename** a document or folder by double-clicking it (or right-click → Rename). A renamed document stays open, and so do open files inside a renamed folder.
- **Right-click** a document for Rename and Delete; right-click a folder for New document, New folder, Rename and (for top-level folders) Remove from workspace.
- **Delete** doesn't ask first. A toast offers **Undo** for 10 seconds; the file also goes to the Recycle Bin. Undo works until the app closes, for the last 20 deletions.

## Dictionary

The Words panel (Ctrl+D) reads a local `wiktionary.db`. If none is found, click **Download Wiktionary** in the panel: it downloads the English Wiktionary extract from kaikki.org (about 500 MB compressed), builds the database in `%APPDATA%\Verdandi Writer\wiktionary.db` (roughly 1 GB) and starts using it. You can cancel at any time. **Choose an existing wiktionary.db…** points the app at one you already have.

The panel is one column: the word's definitions, then its etymology, thesaurus, your lexicon entry and links to dictionary sites. The tabs at the top scroll to each part (and follow along as you scroll), and a new word opens at the part you chose last. **Save word** in the Lexicon part keeps the word, a definition, tags, synonyms, the sentence it came from and a note in your lexicon, one Markdown file a word in `%APPDATA%\Verdandi Writer\lexicon`.

**Saved words** (the bookmark button in the panel's header, or **Browse your saved words…**) opens them on a page of their own: search them (plain words, or `tag:`, `syn:`, `word:` and `def:`), narrow them by tag, sort them A to Z or by when they were saved, and read or edit one beside the list, with its dictionary entry under it. **New word**, Enter on a search with no match, or **Add “…”** adds a word; its definition is filled in from the dictionary when there is one. A plain search also looks in the dictionary: the words that start with it are listed under **In the dictionary** (shortest first), each with its part of speech and first sense; choose one to add it with that sense as its definition, or to show it if it is already saved (✓).

## Appearance

**Settings** (status bar) has a color scheme (match Windows, light or dark) and a palette: Ogma, Parchment, Slate or Mono. Each palette has a light and a dark variant. Palettes are sets of CSS variables under `[data-palette]` in `app/src/renderer/src/styles.css`, so adding one means a new block there and an entry in `PALETTES` in `app/src/shared/preferences.ts`. The UI is built with Tailwind CSS (utilities read the same variables), Radix UI for menus and dialogs, and Lucide icons.

## AI

Open the **AI** panel (button in the document header, or Ctrl+J). It has two views, **Tools** and **Chat**, and remembers which one you last used.

**Tools** are one-shot tasks:

- **Draft output from notes** — for the section at the cursor, drafts its text from its notes, its current text and the notes before the first section (outline, sources). When it finishes, the draft appears in that section's editor as suggested changes, word by word where a paragraph was edited and whole where it was rewritten. Deletions are struck through and insertions highlighted, each with ✓ / ✕; the bar above the editor has **Next**, **Reject all** and **Accept all**. Nothing changes until you accept, and Ctrl+Z undoes an accept or reject (bringing the suggestion back). Keep writing meanwhile: suggestions follow the text, and one you type over is dropped. The text as it was before the draft is saved to History first, labelled "Before AI: …". **Suggest again** in the AI panel re-places the draft if you dismissed it or the editor was closed.
- **Analyze** — the selection or the focused file: local measurements (reading ease, sentence length and spread, repeated words) plus the model's notes on tone, structure, readability and style.
- **Analyze structure** — order, balance, gaps and overlaps across the whole document, from its outline, section sizes and opening lines.
- **Word choice** — alternatives for the word at the cursor; ↵ replaces it.

**Chat** is a conversation about your work: feedback, ideas, wording. **Enter** sends and **Shift+Enter** starts a new line. With **Attach focused text** on, each message includes the selection, or the whole focused file if nothing is selected (up to about 24,000 characters; inline notes blocks are left out), along with the document and section names. The model sees the whole conversation. The conversation stays put when you switch drawers or close the panel, and keeps streaming meanwhile; **New chat** clears it, and so does reloading the window. Chat follows the same model picker, mode and routing as the tools.

With **Agent** on, the chat can act on your work: ask it to tighten a section, check the piece for consistency, or carry a change through every section. It works in steps, using tools to list the open files, read them (unsaved edits included), read the outline, and search the workspace, then suggests edits. Each tool it uses shows as a line in its reply. Edits are never written directly: they appear in the editor as suggestions, exactly like a draft, so you accept or reject each one. It can only edit files that are open, and the first edit to a file in each answer saves a "Before AI" version to History. **Stop** ends it after the current step, and it stops on its own after 30 steps. Agent mode needs a model that can use tools: Claude, OpenAI, an OpenAI-compatible host, or an Ollama model that lists **tools** among its abilities (Settings → Routing → Agent); Gemini and the transformers-based local model are skipped. Small local models often use tools poorly.

Set up providers under **⚙ AI settings**:

- **Keys** — Anthropic, OpenAI, Gemini, and an optional OpenAI-compatible host (base URL + key; works for OpenRouter-style hosts or LM Studio's local server). Keys are encrypted with Windows (DPAPI) and passed only to the local AI server.
- **Local models** — models in [Ollama](https://ollama.com): see below.
- **Models** — profiles (provider + model id). Claude defaults to `claude-opus-5`; OpenAI/Gemini/compatible profiles need a model id. **Test** checks one profile with no fallback.
- **Routing** — the order each task tries models in. **Local / Hybrid / Cloud** filters that list; unavailable models are skipped, and a model that fails before writing anything falls back to the next.
- **Prompts** — each task's prompt is an editable Markdown file. In `chat.md` the part above `=== user ===` is the system prompt (with `{{document}}`, `{{section}}` and `{{context}}`), and `{{message}}` is the message you type; earlier turns are sent before it. `agent.md` works the same way for agent mode, but keep its system part free of placeholders: it is resent unchanged with every step.

### Local models with Ollama

[Ollama](https://ollama.com/download) runs open models on this computer, on an NVIDIA, AMD or Apple GPU or on the processor, so nothing leaves the computer and nothing is paid per use. Install and start it; Verdandi finds it at `http://127.0.0.1:11434` (change the address under **⚙ AI settings → Local models**).

**Local models** lists the models Ollama has downloaded, with size on disk, parameter count, compression (e.g. `Q4_K_M`), the longest context each takes, what it can do (tools, thinking, vision), and whether it's in memory and where. From there you can download a model by name (browse [ollama.com/library](https://ollama.com/library)) and watch its progress, delete one, free its memory, or **Use** it: that adds a model profile and puts it in every task's routing, ahead of the transformers model (and in Agent only if it can use tools). In **Local** mode only local models run.

Each request gets a context window sized to it (at least 8K tokens, at most what the model takes), so a long document isn't silently cut. A thinking model (Qwen 3, DeepSeek R1…) answers without thinking unless its profile turns **thinking** on under **Models**.

### The transformers model

The transformers model runs on your own NVIDIA GPU, so nothing leaves the computer and nothing is paid per use. It needs PyTorch and the transformers stack: run `.\scripts\setup-sidecar.ps1` without `-NoTorch`. If transformers or accelerate are missing, the local model shows as unavailable, with what's missing, instead of accepting a request it can't run. With bitsandbytes installed (the setup script installs it) the model loads in 4-bit, which takes about a third of the memory; without it, it loads in 16-bit.

**Choosing a model.** The default is Qwen 2.5 7B Instruct. To use another, add a profile under **⚙ AI settings → Models** with the provider **Local model (GPU)** and a Hugging Face model id (or the path of a folder holding one), then put it first under **Routing**. Instruction-tuned chat models work; base models don't. As a rough guide:

| Model | Download | GPU memory (4-bit) | Notes |
|---|---|---|---|
| `Qwen/Qwen2.5-3B-Instruct` | about 6 GB | about 3 GB | quick; fine for word choice and short feedback |
| `Qwen/Qwen2.5-7B-Instruct` (default) | about 15 GB | about 6 GB | the best balance on an 8–16 GB card |
| `Qwen/Qwen2.5-14B-Instruct` | about 30 GB | about 10 GB | better drafting and analysis, slower; needs 12 GB or more |

A model that doesn't fit entirely on the GPU is refused rather than run slowly on the CPU.

**The first run downloads the model.** It goes into the Hugging Face cache (`%USERPROFILE%\.cache\huggingface\hub`; set `HF_HOME` before starting the app to put it elsewhere), and only the first time. The chat shows how far it has got every few seconds, then how long loading onto the GPU is taking. The download keeps going if you close the chat or start a new one, and a later message picks it up where it is. If the app or the computer stops mid-download, the next run starts that file again; the partial files the stopped download left are removed once the model is complete. After that, loading takes a minute or so, and the model is unloaded after 10 idle minutes to give the GPU memory back.

Every run is logged (task, model, token usage, input hash, output) to `%APPDATA%\Verdandi Writer\ai-history\<month>.jsonl`.

## Finding, exporting and tracking

- **Search** (sidebar tab, Ctrl+Shift+F) looks through every text file in the workspace folders. The index is built the first time you open Search and then kept current as files change. *Related to the current passage* lists paragraphs elsewhere that share the focused passage's key words.
- **Export** (Settings → Export, Ctrl+,) writes the open document's text without its notes, or one layer (such as only the notes), or every layer, as PDF, HTML or Markdown. Obsidian's `![[image.png]]` embeds become images (looked for in the document's `attachments/` folder) and `[[links]]` become plain text.
- **History** (⟲ on any editor) lists earlier versions of that file — saved automatically at most every 10 minutes while you edit, plus snapshots you take and a "Before AI" version whenever the AI suggests changes — with a diff against the current text and Restore. Versions are kept in `%APPDATA%\Verdandi Writer\snapshots`, never in your folders.
- **Stats** (chart button in the document header) fills the middle of the window and scrolls; it opens on the focus layer, and the **Layer** picker switches to any other. For the layer chosen: words, characters, reading and reading-aloud time, sections with something in it, words a section, paragraphs, estimated pages (250 words a manuscript page; its tooltip gives paperback pages at 300), the longest section, and each section's words with a bar for its share. The text has a word goal with progress. **Vocabulary and grammar** measures the chosen layer (variety, sentence length and rhythm, passive voice, adverbs, fillers, dialogue…); the text's measures also keep a history, day by day. **Compare** sets the chosen layer against another (a draft-like layer first): words added, cut and kept, how alike they are, new and emptied sections, and each section's change, in document order or most changed first; choose a section to see its sentences, cut ones struck through in red and added ones in green. It compares sentence by sentence, so a sentence changed at all counts as cut and added. **Terms** tracks the words a document defines: add them by hand (comma-separated) or from **Suggest terms** (what the layer puts in bold or italics, terms quoted mid-sentence, and capitalized words it uses often). Each shows its uses, sections, where it is first used and where it is defined (its first use in bold, italics or quotes), a warning when it is used before that, and a strip of its uses across the sections. The list is kept per document on this computer. Above it, **Your saved words** shows the words in your lexicon that the layer uses, most used first, with the same columns (the definition shows on hover); **Track** adds one to the document's terms, to see where it is defined. **All layers** puts every layer's words side by side, section by section. Words written per day are shown too; today's net count is in the status bar.
- **Read aloud** (speaker button in the document header) reads the document in the focus layer, from the cursor (or the section at the top of the screen), sentence by sentence: the sentence being read is highlighted and kept in view, and it goes on through the sections in view, leaving out collapsed and hidden ones. The floating controls go back or on a sentence, pause (playing again reads the text as it is now), and set the speed and the voice (Windows' installed voices), which are kept on this computer. Markdown's marks, images and link targets are not read.
- **Outline** (sidebar tab) shows the document as a tree: its sections nested by level (a document folder's section `level` fields, else their headings' levels), with the headings inside them. Expand or collapse a branch with its arrow, or all of them at once; click a line to go there. **Copy** copies the outline as a Markdown list.
- **Find** (Ctrl+F) opens a box in the document's top right corner that finds in the box (section text or layer) that last had the focus: every match is highlighted, Enter and Shift+Enter move between them, and the options match case, whole words or a regular expression. The arrow at its left shows **Replace** (Enter replaces one, Ctrl+Enter all). Escape closes it and puts the cursor back on the match.
- **Vocabulary and grammar** (a tab in Stats) measures each section's text and the whole document: vocabulary variety (the share of different words in every run of 50, so it doesn't fall as a text grows), different words, word length, long words, lexical density, sentence length and rhythm, passive voice, -ly adverbs, filler words, questions, dialogue and reading ease, plus the most repeated words. Each day a save changes a section, its measures are recorded (in `style-history.json` in the app's data folder), and each measure shows a trend line and its change since the first day recorded. Passive voice and adverbs are estimates from word shapes.

## Editing safety

Files are edited in place, so saving is careful:

- The encoding (UTF-8, UTF-8 BOM, UTF-16, Windows-1252) and line endings are detected on open and restored on save. Unchanged files round-trip byte for byte. If you type a character Windows-1252 can't store, the file is saved as UTF-8 and a notice says so.
- Saves are atomic (temp file + rename) and autosave runs 1.2 s after you stop typing, on blur, when switching files and on close.
- Before Verdandi Writer first overwrites a file in a session, it copies the original to `%APPDATA%\Verdandi Writer\backups\<session>\`. Backups older than 30 days are pruned.
- If the file changed on disk since it was opened, Verdandi Writer stops and asks: load the disk version, or keep yours.

Set `VERDANDI_USER_DATA` to a folder to run against a throwaway profile (settings, backups) instead of your real one.

The app keeps its settings, keys, history and dictionary in `%APPDATA%\Verdandi Writer`. On first launch it moves the profile over from `%APPDATA%\Ogma`, the folder it used before the rename, and points saved paths at the new folder. App-specific environment variables use the `VERDANDI_` prefix.

## Checks

```powershell
cd app; npm run lint; npm run typecheck; npm test; npm run build
cd sidecar; .\.venv\Scripts\python.exe -m pytest -q
```

## How the app and sidecar connect

- The app spawns `sidecar/.venv` Python on a free `127.0.0.1` port with a random per-launch bearer token (passed by environment variable, never on the command line).
- Every sidecar route requires the token. The renderer never talks to the sidecar directly; it goes through the main process over IPC.
- The sidecar is given the app's process id and exits when the app does, so it cannot outlive the app, even after a crash.
- If the sidecar dies or fails three health checks, the app restarts it with backoff, up to three attempts, then shows the error and logs.
- `VERDANDI_PYTHON` and `VERDANDI_SIDECAR_DIR` override the Python and sidecar locations.

## License

[GPL-3.0-or-later](LICENSE), for both the app and the sidecar. Forks and modified versions
you distribute must also be released under the GPL. An [additional permission](LICENSE-EXCEPTION)
allows distribution through app stores such as Apple's, as long as the source stays freely
available elsewhere. Contributions are accepted under the same terms. The Wiktionary data the app downloads
keeps its own terms (CC BY-SA and GFDL).
