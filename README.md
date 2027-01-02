# Verdandi Writer

A Markdown editor for writing, vocabulary and linguistic research. See [PLAN.md](PLAN.md) for the design and roadmap.

Verdandi is one of three Norn apps: **Urdr Reader** is for reading (highlights from it land in your notes) and **Skuldr Social** for publishing (finished drafts go there as pages or stories).

- `app/`: Electron + React + TypeScript desktop app
- `scripts/`: `dev.ps1`, to run the app and try it on the samples
- `docs/FORMAT.md`: the document format (one file per layer, sections as headings), for converting Markdown you already have

## Setup (Windows, PowerShell)

Requires Node.js 22.18+ and, beside this folder, [norns-kit](https://github.com/spectralradiance/norns-kit) with its packages built (`npm install; npm run build -w @norn-apps/ai-core -w @norn-apps/git-sync -w @norn-apps/speech-listen`). For local models, also install [Ollama](https://ollama.com/download).

```powershell
cd app; npm install   # also downloads the Electron binary
```

## Run

```powershell
.\scripts\dev.ps1
```

The AI panel's icon with a dot shows whether the AI is on. Click it (or open **Settings → AI status**) for GPU memory, whether Ollama is running, which AI providers have keys, a log of runs, and a button to turn the AI off or on.

API keys are set in the app under **AI → ⚙ AI settings → Keys** (stored encrypted). Keys already in the environment the app starts from (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) also work; keys saved in the app take precedence.

**Gjallarhorn**, which keeps the Norn apps up to date, can look things up in your workspace folders for its chat, whether Verdandi is open or not. It only reads, and leaves out documents that seem to have a password or key in them.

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

**Layers.** Every section of a document has the same layers: its text, plus the layers the main file declares (notes to begin with) and any other `<Document> - <Name>.md` file in its folder. A layer's name can have spaces (`draft 11-21`) and shows as written. Add, rename or delete layers with **Manage layers…** at the bottom of the focus layer dropdown in the header (or **Layers…** in a section's ⋯ menu). A layer's file is made when it first has content, and a section with nothing in a layer has no heading in its file. Renaming a layer renames its file; deleting one that has anything in it asks first, keeps an earlier version in History, and moves its file to the Recycle Bin. **Lock** a layer with the lock beside it in the Layers dialog, and it can be read, searched and copied but not edited or deleted, by you or by AI suggestions, until you unlock it. The locked layers' tabs stand together after the others, behind a lock, over the document and beside a section; dragging reorders tabs within each group. Sections can still be moved and renamed, but not split, merged or deleted when that would change what a locked layer holds. A layer's kind (prose, list or gallery) is recorded in the main file. A **gallery** layer shows its images as a grid: **Add images…** (or drop image files on it) copies them into the document's `attachments/` folder and embeds them as `![[name.png]]`. Drag images to reorder them, remove one with its ×, and use **Edit as text** for the Markdown. A **list** layer, chosen as the first layer, reads as one outline of the whole document. Images embedded as `![[name.png]]` show as images in any layer.

**Document types.** The **Layers** dialog also chooses how a document's layers relate. **Sections** (as documents start out) gives every layer the same sections, matched by heading, for books and long work. **Whole** makes each layer a text of its own with whatever headings it likes, for articles, where a draft and the finished text differ: the layers still open side by side, but nothing is matched, and there are no section buttons or fields. **Track as one article…** in the Views menu sets this and gives the article a status in one step (see **Articles**). Switching changes only a line in the main file's frontmatter, so nothing is lost either way; going back to Sections, headings in a layer that match none in the text are named in a notice.

**Independent layers.** To break the link for one layer only, use its **Linked** button in the **Layers** dialog. The layer becomes a text of its own with its own headings (a draft that has drifted from the finished text, say), while the others still go section by section. It shows whole on its tab and beside any section, and Stats compares it whole. No words change, and pressing the button again links it back by heading.

**Comments.** Select some words and press **Ctrl+Alt+M** (with nothing selected, the comment is on the cursor's paragraph), then write the comment in the column on the right. The words are highlighted with a small number; click them for their comment, or click a comment's quote to go to its words. The comments button in the document header shows how many there are, and opens or closes the column. Every layer can have comments, in either type of document; a locked layer's can be read but not changed. A comment whose words are deleted stays, marked as such, until you delete it. Comments are kept in each file as a table at its end, so they can be read in Obsidian too, and exports, reading aloud and the chat's attachments leave them out.

The sidebar lists a document folder as one document. Sections are matched across the files by their headings. Renaming a section renames its heading in every file, and its fields follow it. Move a section with **Move up** / **Move down** in its ⋯ menu. Splitting a section can start from any layer (Ctrl+Alt+S, or **New section from…** in the ⋯ menu): from the text, the paragraphs from the cursor (or the selection) move to the new section; from another layer, the lines from the cursor (or the selection) leave that layer and become a new section after it, with blank text. Merging moves a section's text into the section above. Saving writes only the files whose content changed, and puts each layer file's sections in the main file's order. Files edited in Obsidian are picked up as they change. A heading in a layer file that matches no section is kept in its file and named in a notice; one renamed in a single file is paired with its section when it sits where that section would be. **Fields** (status, tags and so on) are kept under `sections` in the main file's frontmatter. **Show name as a heading** is a field too (`heading: false` when it is off): exports show the name as a heading or leave it out.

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

**Units.** For a long work written a piece at a time, **Views → Show unit marks** puts a small mark beside each unit: a section with no deeper section under it. Click a mark, in the document or the outline, to set the unit's **status** (to write, written, compared or done; the day it becomes done is kept) and what **reading its draft** decided (keep, reduce or rethink). The outline counts how many units are read and done. **Read the drafts** (the open book in the document's bar, or **Read the draft** in a section's ⋯ menu) shows one unit's draft on a page of its own, which can't be edited there, with the marks and your notes beside it; the arrows go to the next and previous unit, and it is still there after a restart. The draft is the layer called `draft`, or else the first text layer whose name starts with it. The marks are ordinary fields, so the Views filter can use them (`reading: rethink`). Documents show none of this until it is turned on.

**Writing sessions.** With unit marks on, the pen in the document's bar (or **Start a writing session…** in a unit's ⋯ menu) opens one unit on a page of its own, in three steps you move between freely. **Read** shows its draft, with your notes beside it. **Write** shows only your own text and, if you want them, your notes; the draft, the other layers, the sidebar and the AI are put away, and **Show the draft** asks once before it does. **Compare** puts your text and the draft side by side, with the phrases of six words or more they share listed over the draft. The page keeps the time and needs nothing typed, so it can stand open while you write on paper.

It starts by asking how much you have in you today: a little, some or plenty. Each has a time to keep in mind, or **Just start** has none. When your recent sessions of that kind were shorter, the time comes down to match; it never goes up because you did more. Change it from the clock at any time, or leave the session there for later. Nothing happens when the time is reached, and any session counts as a full one. **End session** offers a line for **what comes next**, which is there when you return to the unit. **Session record…** (in the pen's menu) lists every session with its day, time and words, and takes ones done on paper; it doesn't count streaks or missed days. A session survives a restart.

**Articles.** An article is written whole, so it is one unit. **Views → Track as one article…** gives it one status and one reading mark, by its name over the document, in the outline and in the sidebar, where a folder of articles shows how far each has come without opening them. A writing session then takes in the whole text: read all of the draft, write without it, and compare the two. The text and the draft stop being matched by heading, so yours can have headings of their own. No words change, and choosing **Sections** in the Layers dialog goes back. The same dialog offers to lock the draft; it stays unlocked unless you tick that. Documents are never made articles without being asked.

**Jot a line** (Ctrl+Shift+J, or the Edit menu) adds one line to the notes of any unit or section, in any document in the workspace, without leaving the one you are in.

**My words only**, a switch at the top of the AI panel's Tools, keeps the AI from putting words into that document: it can't draft into it, suggest edits or replace a word. It can still answer questions, look for what is missing and check facts. What you write or paste is never checked.

On a wide window the primary side is on the left and the secondary on the right; on a narrow one (a phone, or a window squeezed by the side panels) they stack, primary on top. A row is as tall as its primary text, and the secondary side scrolls within it. Drag a row's bottom edge to make it taller or shorter (both sides then scroll); double-click the edge to fit the text again. The side panels can be hidden for one section (the eye icon on the first, or the icon at the row's right edge to bring them back) or for the whole document (the columns button in the header, which also resets the per-section choices). Heights and per-section choices are remembered for each file.

Each section has a **⋯ menu** (at the top right of the row): **Rename section**, **Show name as a heading** (switch between a heading in the text and a name only), **Move up** / **Move down**, **Merge into** the section above (its heading becomes a subheading; a name is dropped), **Merge the next section into this**, **New section from this paragraph**, hide or show the other side, fit the height to the text, and **Delete section…** (an earlier version is kept in History). To start a named section at any paragraph, put the cursor in it and press **Ctrl+Alt+S**, then type the name: the new section starts at the line the cursor is on (paragraphs need not be separated by blank lines) and runs to the end of the section. With text selected, only the selected paragraphs become the new section, and the text after them continues as "Name (continued)", so nothing moves. A section is never left with only its heading.

Edits on either side go straight into the file: notes typed for a section without any start a `::: notes` block at its end, and existing blocks stay where they are in the text. A heading or notes markers typed into a side are sorted into rows when you leave it. **Ctrl+Alt+N** moves round a section's text and its other layers, opening them beside it, and the arrow keys move on to the next or previous section at the end of one. Headings inside notes never start a section. Word counts keep the layers apart (the status bar counts the focus layer only: its words, reading time, and how many sections have something in it), exports leave notes out (or export only the notes), AI Analyze ignores them, and **Draft output from notes** drafts the section at the cursor from its notes.

**New document** (the page with a + at the top of the Files panel, folder right-click, or the + on a folder) makes a document folder with one empty section, "Introduction". An empty section shows only its name, taking little room; click beside or under the name to write in it, and it shrinks back if you leave it empty.

## Working in the sidebar

The sidebar shows the workspace folders with their subfolders and documents; click a document to switch to it. Its sections and headings are in the **Outline** tab. The buttons at the top make a new document or a new folder, in the workspace folder you choose. **Drag** a document or folder onto another folder to move it there on disk (held over a closed folder, it opens; the bar at the bottom offers Undo); its version history, goals, views and chats go along, as they do when you rename it. The list keeps folders first, by name. **File → Open File…** (Ctrl+O) opens Markdown files, adding their folder to the sidebar; **File → Open Folder…** (Ctrl+Shift+O) adds folders, opening one that is a document. The **View** menu lists the panels and modes with their shortcuts. A workspace folder that is itself a document shows as that document. Starting Verdandi with folders or Markdown files on its command line (or in `VERDANDI_OPEN`, separated by `;`) adds them to the workspace and opens the first document among them; starting it again while it runs does the same in the open window. To reorder, merge or rename sections, use each section's ⋯ menu in the editor.

- **Rename** a document or folder by double-clicking it (or right-click → Rename). A renamed document stays open, and so do open files inside a renamed folder.
- **Select text** in a document, with the mouse or Shift and the arrow keys, and a small bar of icons appears over it: **Read aloud** (only the selected text), **Open in AI panel** (the chat, with the selection attached and the cursor in the message box), **Open in dictionary** (a word or short phrase), **Add comment**, **Cut** and **Copy**. A locked layer has no Add comment or Cut; reading mode and focus mode, where the side panel is hidden, leave out the AI panel and dictionary too. Escape, or carrying on typing, puts the bar away.
- **Right-click** a document for Rename and Delete; right-click a folder for New document, New folder, Rename and (for top-level folders) Remove from workspace.
- **Delete** doesn't ask first. A toast offers **Undo** for 10 seconds; the file also goes to the Recycle Bin. Undo works until the app closes, for the last 20 deletions.

## Dictionary

The Words panel (Ctrl+D) reads a local `wiktionary.db`. If none is found, click **Download Wiktionary** in the panel: it downloads the English Wiktionary extract from kaikki.org (about 500 MB compressed), builds the database in `%APPDATA%\Verdandi Writer\wiktionary.db` (roughly 1 GB) and starts using it. You can cancel at any time. **Choose an existing wiktionary.db…** points the app at one you already have.

The panel is one column: the word's definitions, then its etymology, thesaurus and links to dictionary sites. The tabs at the top scroll to each part (and follow along as you scroll), and a new word opens at the part you chose last. **Save word**, under the word, opens it in the **Lexicon** tab, which keeps the word, a definition, tags, synonyms, the sentence it came from and a note in your lexicon, one Markdown file a word in `%APPDATA%\Verdandi Writer\lexicon`.

The search box also takes questions, answered at once from the same database, with no connection needed:

- **Similar and opposite words**: `other words for summer`, `synonyms of bright that start with s`, `opposite of brave`. When Wiktionary lists none, words defined by the one you asked about are shown instead, and labelled as such.
- **Words by kind, meaning and spelling**: `adjectives that start with t and describe a color`, `5-letter nouns about the sea`, `words ending in ndous`.
- **Etymology**: `etymology of truth and trust`, `are regal and royal related?` It sets the lines of descent side by side and names a shared ancestor, or a word both entries lead to, if there is one.

Click a word in an answer to look it up; Back returns to the answer. **Summarize with AI** adds a short written answer from the model Word choice uses. It runs only when you click it, and sends the question and what the dictionary found, nothing from your documents. A phrase that is neither an entry nor a question of these kinds offers **Ask the AI** instead. The prompt is `ask.md`, editable like the others.

The **Lexicon** tab (Ctrl+Shift+D), between Words and AI, holds your saved words: search them (plain words, or `tag:`, `syn:`, `word:` and `def:`), narrow them by tag, sort them A to Z or by when they were saved, and choose one to read or edit it, with its dictionary entry under it (beside the list, when the panel is dragged wide). **New word**, Enter on a search with no match, or **Add “…”** adds a word; its definition is filled in from the dictionary when there is one. A plain search also looks in the dictionary: the words that start with it are listed under **In the dictionary** (shortest first), each with its part of speech and first sense; choose one to add it with that sense as its definition, or to show it if it is already saved (✓).

## Appearance

**Settings** (status bar) has a color scheme (match Windows, light or dark) and a palette: Ogma, Parchment, Slate or Mono. Each palette has a light and a dark variant. Palettes are sets of CSS variables under `[data-palette]` in `app/src/renderer/src/styles.css`, so adding one means a new block there and an entry in `PALETTES` in `app/src/shared/preferences.ts`. The UI is built with Tailwind CSS (utilities read the same variables), Radix UI for menus and dialogs, and Lucide icons.

## AI

Open the **AI** panel (button in the document header, or Ctrl+J). It has two views, **Tools** and **Chat**, and remembers which one you last used.

**Tools** are one-shot tasks:

- **Draft output from notes** — for the section at the cursor, drafts its text from its notes, its current text and the notes before the first section (outline, sources). When it finishes, the draft appears in that section's editor as suggested changes, word by word where a paragraph was edited and whole where it was rewritten. Deletions are struck through and insertions highlighted, each with ✓ / ✕; the bar above the editor has **Next**, **Reject all** and **Accept all**. Nothing changes until you accept, and Ctrl+Z undoes an accept or reject (bringing the suggestion back). Keep writing meanwhile: suggestions follow the text, and one you type over is dropped. The text as it was before the draft is saved to History first, labelled "Before AI: …". **Suggest again** in the AI panel re-places the draft if you dismissed it or the editor was closed.
- **Analyze** — the selection or the focused file: local measurements (reading ease, sentence length and spread, repeated words) plus the model's notes on tone, structure, readability and style.
- **Analyze structure** — order, balance, gaps and overlaps across the whole document, from its outline, section sizes and opening lines.
- **Word choice** — alternatives for the word at the cursor; ↵ replaces it.

**Chat** is a conversation about your work: feedback, ideas, wording. **Enter** sends and **Shift+Enter** starts a new line. The paperclip (**Attach**) is lit while something goes with each message, and opens the choice of what. Selected text always goes first. If nothing is selected, the message includes your choice: **this section’s** part of the layer your cursor was last in (its Draft, say), **this section, every layer**, or **the whole** of that layer through every section. **Nothing** sends only your words. Up to about 24,000 characters are sent, along with the document and section names. The line under the message box shows which: the layer and section, with the selection quoted (cut with … when long), its word count and a note when it is too long to send whole. The model sees the whole conversation. The conversation stays put when you switch drawers or close the panel, and keeps streaming meanwhile. Each chat is saved as you go (about once a second while a reply streams) to `%APPDATA%\Verdandi Writer\chats`, one file per chat, and the open chat comes back when the window reloads or the app restarts; a reply cut off by closing the window is marked as interrupted. A chat is named by its own model, which summarizes your first message in a few words after the first reply (one more small request; a message of four words or fewer is its own name). Until then, or if that fails, the name is a short form of the message. **Each document has its own chats.** Opening a document brings back the chat last open there, or its newest; if a reply is still running, it finishes first. A chat from before this has no document until you send another message in it, which puts it with the one that is open. They follow the document when you rename it in Verdandi. **New chat** starts a fresh one about the open document, and **History** lists its chats, or with **All chats** those of every document, newest first, with their title, date, number of messages and model: open one to read or continue it (the model sees the earlier messages again), or delete it with ×. Chat follows the same model picker, mode and routing as the tools.

**By voice.** Two buttons by the message box use the microphone:

- **Dictate** (the microphone) writes what you say in the message box, at the cursor, a phrase at a time, for you to change and send. Turning it off mid-sentence still writes down the rest.
- **Talk** (the sound wave) is a conversation: say something, pause for about a second, and it is sent like any other message, with whatever the paperclip attaches; the reply is spoken as it is written, and then it listens again. Talk over the reply to interrupt it, or say "stop" or "wait" to quiet it. The strip over the message box shows what it is doing, with a button to stop the reply and the voice to speak in, which is the one Read aloud uses, at its speed. Until you choose one, it is Kokoro's Heart. With the computer's own voices it can't tell the reply from you, so it doesn't listen while they speak: use the button. Replies to spoken messages are asked to be short and plain.

Escape turns the microphone off, and so does leaving the chat or reading something aloud. Your voice stays on this computer: speech is noticed by Silero and written down by Whisper (small), on the graphics card, and only the words go to the chat's model. The first use downloads them (about 410 MB, and 330 MB for Kokoro's voice), unless another Norn app already has: they are kept in one folder for all of them, `%LOCALAPPDATA%\Norns\speech-models`, each at a fixed version and checked. After that they work offline. They stay in graphics memory (about 1.2 GB) for five minutes after you stop. Without WebGPU, a smaller Whisper runs on the processor, taking several seconds for each thing said. Speech is taken to be in the language Windows is set to, and unusual names may be misspelled.

With **Agent** (the robot) on, the chat can act on your work: ask it to tighten a section, check the piece for consistency, or carry a change through every section. It works in steps, using tools to list the open files, read them (unsaved edits included), read the outline, and search the workspace, then suggests edits. Each tool it uses shows as a line in its reply. Edits are never written directly: they appear in the editor as suggestions, exactly like a draft, so you accept or reject each one. It can only edit files that are open, and the first edit to a file in each answer saves a "Before AI" version to History. **Stop** ends it after the current step, and it stops on its own after 30 steps. Agent mode needs a model that can use tools: Claude, OpenAI, Gemini, an OpenAI-compatible host, or an Ollama model that lists **tools** among its abilities (Settings → Routing → Agent). Small local models often use tools poorly.

Set up providers under **⚙ AI settings**:

- **Keys** — Anthropic, OpenAI, Gemini, and an optional OpenAI-compatible host (base URL + key; works for OpenRouter-style hosts or LM Studio's local server). Keys are encrypted with Windows (DPAPI) and kept on this computer; each goes only to its own provider.
- **Local models** — models in [Ollama](https://ollama.com): see below.
- **Models** — profiles (provider + model id). Claude defaults to `claude-opus-5`; OpenAI/Gemini/compatible profiles need a model id. **Test** checks one profile with no fallback.
- **Routing** — the order each task tries models in. Models that are not set up are skipped, and a model that fails before writing anything falls back to the next.
- **Prompts** — each task's prompt is an editable Markdown file. In `chat.md` the part above `=== user ===` is the system prompt (with `{{document}}`, `{{section}}` and `{{context}}`), and `{{message}}` is the message you type; earlier turns are sent before it. `agent.md` works the same way for agent mode, but keep its system part free of placeholders: it is resent unchanged with every step. `title.md` is what names a chat.

### Ask my notes

**Ask** (right panel, Ctrl+Shift+A) answers quick questions from folders of notes. Under **Folders and model**, add the folders and turn each on or off. Then type a word or a question, or choose **Exact phrase** to find a string exactly as typed, even inside a word (only capitals, spacing and the shape of quotes and dashes are ignored). **Ask** (Enter) finds the passages and summarizes them; **Search only** leaves the summary out and needs no model.

- **The passages are the notes themselves**, copied word for word from the files, with the file and line. **Show around it** adds the text before and after, **Show in folder** finds the file, and **Open** appears for files in the workspace. Copies of the same passage show once.
- **The summary** is written by the Ollama model from the best passages that fit (about 28,000 characters); the heading says how many of how many. Numbers go to the passage they cite. Each quote is looked up in the passages: a match is highlighted, and one whose words aren't there is underlined and marked “not in your notes”.
- **It stays on this computer.** The summary goes to Ollama directly, never through the rest of the app's AI, and is refused if Ollama's address isn't this computer or the model runs on Ollama's own servers. The folders have an index of their own (`%APPDATA%\Verdandi Writer\notes.db`, which holds a copy of their text), so the AI panel's agent can't search them, unless the same folder is also in the workspace. Questions and answers aren't saved.
- **Files that look like they hold passwords, keys or card numbers are left out**, and none of their text is stored. The panel lists them, and any can be let in. The check goes by patterns, so it can miss one, or hold back a file that is harmless.

### Local models with Ollama

[Ollama](https://ollama.com/download) runs open models on this computer, on an NVIDIA, AMD or Apple GPU or on the processor, so nothing leaves the computer and nothing is paid per use. Install and start it; Verdandi finds it at `http://127.0.0.1:11434` (change the address under **⚙ AI settings → Local models**).

**Local models** lists the models Ollama has downloaded, with size on disk, parameter count, compression (e.g. `Q4_K_M`), the longest context each takes, what it can do (tools, thinking, vision), and whether it's in memory and where. From there you can download a model and watch its progress, delete one, free its memory, or **Use** it: that adds a model profile and puts it in every task's routing, first for Analyze and Word choice and last for the other tasks (and in Agent only if it can use tools). In **Local** mode only local models run.

To find a model, **Download** offers three ways, each marking whether the download fits your graphics card (with room for the context), is tight, or is too big and will run partly on the processor:

- **Suggested**: a short list from Ollama's library, small to large.
- **From Hugging Face**: search GGUF models on [huggingface.co](https://huggingface.co/models?library=gguf), most downloaded first; open one to see each compression level with its size, and download it through Ollama (as `hf.co/owner/repo:Q4_K_M`). Builds split into several files, and repositories that need a Hugging Face sign-in, are shown but can't be downloaded this way.
- **By name**: any name Ollama accepts.

Each request gets a context window sized to it (at least 8K tokens, at most what the model takes), so a long document isn't silently cut. A thinking model (Qwen 3, DeepSeek R1…) answers without thinking unless its profile turns **thinking** on under **Models**.

Every run is logged (task, model, token usage, input hash, output) to `%APPDATA%\Verdandi Writer\ai-history\<month>.jsonl`.

What the AI did also goes, a line each, in the history all the Norn apps share, in `Documents\Norns\AI history`: answers in the chat and the tools they used, drafts, feedback and suggestions, with the model and the tokens used. It has the start of what you asked, but not what was written. Valkyrie's **AI history** page shows it. Ask my notes is in neither.

## Finding, exporting and tracking

- **Ask my notes** (the **Ask** tab in the right panel, Ctrl+Shift+A) searches folders of notes that are not in the workspace and summarizes what it finds with a model on this computer. See below.
- **Search** (sidebar tab, Ctrl+Shift+F) looks through every text file in the workspace folders. The index is built the first time you open Search and then kept current as files change. *Related to the current passage* lists paragraphs elsewhere that share the focused passage's key words.
- **Export** (Settings → Export, Ctrl+,) writes the open document's text without its notes, or one layer (such as only the notes), or every layer, as PDF, HTML or Markdown. Obsidian's `![[image.png]]` embeds become images (looked for in the document's `attachments/` folder) and `[[links]]` become plain text.
- **History** (⟲ on any editor) lists earlier versions of that file — saved automatically at most every 10 minutes while you edit, plus snapshots you take and a "Before AI" version whenever the AI suggests changes — with a diff against the current text and Restore. Versions are kept in `%APPDATA%\Verdandi Writer\snapshots`, never in your folders.
- **Stats** (chart button in the document header) fills the middle of the window and scrolls; it opens on the focus layer, and the **Layer** picker switches to any other. For the layer chosen: words, characters, reading and reading-aloud time, sections with something in it, words a section, paragraphs, estimated pages (250 words a manuscript page; its tooltip gives paperback pages at 300), the longest section, and each section's words with a bar for its share. The text has a word goal with progress. **Vocabulary and grammar** measures the chosen layer (variety, sentence length and rhythm, passive voice, adverbs, fillers, dialogue…); the text's measures also keep a history, day by day. **Compare** sets the chosen layer against another (a draft-like layer first): words added, cut and kept, how alike they are, new and emptied sections, and each section's change, in document order or most changed first; choose a section to see its sentences, cut ones struck through in red and added ones in green. It compares sentence by sentence, so a sentence changed at all counts as cut and added. For the text, it also shows the **phrases shared** with the other layer: runs of six words or more found anywhere in it, however the sentences around them changed. Each section has a count, and the section chosen shows its text with them underlined; point at one to see which section of the draft it is in. It says only where they are, not whose words they were first. **Terms** tracks the words a document defines: add them by hand (comma-separated) or from **Suggest terms** (what the layer puts in bold or italics, terms quoted mid-sentence, and capitalized words it uses often). Each shows its uses, sections, where it is first used and where it is defined (its first use in bold, italics or quotes), a warning when it is used before that, and a strip of its uses across the sections. The list is kept per document on this computer. Above it, **Your saved words** shows the words in your lexicon that the layer uses, most used first, with the same columns (the definition shows on hover); **Track** adds one to the document's terms, to see where it is defined. **All layers** puts every layer's words side by side, section by section. Words written per day are shown too; today's net count is in the status bar.
- **Read aloud** (speaker button in the document header) reads the document in the focus layer, from the cursor (or the section at the top of the screen), sentence by sentence: the sentence being read is highlighted and kept in view, and the word being said is marked more strongly in it, fading as the voice moves on (with Kokoro's voices the word's place is an estimate; a few computer voices don't report words, and then only the sentence is marked), and it goes on through the sections in view, leaving out collapsed and hidden ones. The floating controls go back or on a sentence, pause (playing again reads the text as it is now), and set the speed and the voice (Windows' installed voices), which are kept on this computer. Markdown's marks, images and link targets are not read. A table is read cell by cell, row by row, with a short pause after each cell and a longer one after each row, and the cell being read is highlighted. A Greek word (or one in another script) with its transliteration after it, as in δαίμων (daímōn, "spirit"), is said once, by the transliteration.
- **Reading mode** (Ctrl+E, or the glasses button in the title bar) shows the document alone, rendered and not editable, and fills the screen; on a phone or tablet that hides the Home and Back buttons too (an iPhone's web app can't). Alt brings the title bar back, as does a tap on a touch screen; Escape leaves the full screen as well. **Contents**, at the left, lists the sections nested by level: click one to go there (reading aloud goes along), fold any part, or put the whole list away.
- **Outline** (sidebar tab) shows the document as a tree: its sections nested by level (a document folder's section `level` fields, else their headings' levels), with the headings inside them. Expand or collapse a branch with its arrow, or all of them at once; click a line to go there. **Copy** copies the outline as a Markdown list.
- **Find** (Ctrl+F) opens a box in the document's top right corner that finds through one layer in every section (the layer of the box that last had the focus, else the main one): every match is highlighted, Enter and Shift+Enter move between them, and the options match case, whole words or a regular expression. The arrow at its left shows **Replace** (Enter replaces one, Ctrl+Enter all). Escape closes it and puts the cursor back on the match.
- **Vocabulary and grammar** (a tab in Stats) measures each section's text and the whole document: vocabulary variety (the share of different words in every run of 50, so it doesn't fall as a text grows), different words, word length, long words, lexical density, sentence length and rhythm, passive voice, -ly adverbs, filler words, questions, dialogue and reading ease, plus the most repeated words. Each day a save changes a section, its measures are recorded (in `style-history.json` in the app's data folder), and each measure shows a trend line and its change since the first day recorded. Passive voice and adverbs are estimates from word shapes.

## Sync

Verdandi can keep your workspace in a private Git repository, so the same documents are on your desktop and your phone. It talks to the host's web API (GitHub, GitLab, Codeberg or another Forgejo), so there is no Git to install and no `.git` folder in your files. A folder in Google Drive or OneDrive stays an ordinary folder.

1. Make an empty private repository on your Git host.
2. Make an access token that can read and write that one repository. On GitHub: **Settings → Developer settings → Fine-grained tokens**, **Only select repositories** with the repository, and **Contents: Read and write**. Settings › Sync links to the right page for your host.
3. In Verdandi: **Settings › Sync**. Paste the repository's address and the token, choose the folder to sync (it starts as the folder holding your workspace folders), and **Connect and sync**. The first sync pushes your documents.

Each workspace folder is a top-level folder in the repository. Only text files inside them sync: `.md`, `.markdown`, `.txt`, `.yaml`, `.yml` and `.svg` (so `attachments/*.svg` and `.verdandi/views.yaml` go along). Files beside the workspace folders, hidden folders other than `.verdandi`, and `.verdandi/converted` and `.verdandi/original` stay on the device. Images in other formats, and text files that aren't UTF-8, don't sync yet.

The desktop syncs at launch, 20 seconds after a save, when its window comes to the front (if the last sync was over a minute ago), and every 5 minutes, so edits made in Drive or by other tools go along too. Open documents reload when a sync changes their files. The status bar shows the state; click it to open Settings › Sync, which has **Sync now**.

When both devices changed a file, the changes merge line by line. When both changed the same lines, this device's lines stay in the file and the other device's are listed under **Edited on both devices** in Settings › Sync, where you can copy them back in. Nothing is lost: the repository also keeps every version.

The token is stored encrypted on the desktop (Windows DPAPI through Electron's safeStorage), and in the app's own storage on the phone. Disconnecting forgets it.

### Cloud drives

**Settings › Sync** can also use Dropbox or Google Drive in place of a repository. The documents go in a folder of ordinary files that Verdandi makes there: `Verdandi` in My Drive, or `Apps/<your app's name>/Verdandi` in Dropbox. The same files sync, and edits merge the same way. Verdandi can't see the rest of the drive.

| | Desktop | Phone and browser | Earlier versions |
| --- | --- | --- | --- |
| Git repository | yes | yes | all of them |
| Dropbox | yes | yes | 30 days or more |
| Google Drive | yes | no: Google gives a browser no lasting sign-in | 30 days |

Put the synced copy in one place only: don't also keep the workspace folder itself inside that same Dropbox or Drive folder.

Dropbox and Google each want the app registered with them once, by whoever builds it. It's free.

- **Dropbox:** at [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps), create an app with **Scoped access** and **App folder**. On its **Permissions** tab turn on `files.metadata.read`, `files.content.read` and `files.content.write`. On **Settings**, leave **Allow public clients** on, and copy the **App key**. The app secret isn't used.
- **Google Drive:** in the [Google Cloud console](https://console.cloud.google.com), make a project and enable the **Google Drive API**. Set up the consent screen for **External** users with the scope `drive.file`, and publish it: while it's in testing, sign-ins end after 7 days. Then create an **OAuth client ID** of the type **Desktop app**, and copy its ID and secret.

Put them in `app/.env.local`, which Git ignores, and build again:

```
VITE_DROPBOX_KEY=…
VITE_GOOGLE_CLIENT_ID=…
VITE_GOOGLE_CLIENT_SECRET=…
```

## Phone

The phone app is the same editor, built for the browser: documents, layers, views, History and sync. It keeps its own copy of the documents on the phone, so it works offline and syncs when it can: at launch, a few seconds after an edit, when you come back to it, when you leave it, and when the network returns. The dictionary, AI, search across folders, statistics and export are desktop-only for now.

```powershell
cd app
npm run dev:web        # http://localhost:5199, with the phone layout below 720 px wide
npm run build:web      # the installable web app, in app/dist-web
npm run preview:web    # serves dist-web on http://localhost:5198, with its service worker
```

- **iPhone:** put `app/dist-web` on any static HTTPS host (it holds no documents and no token). Open it in Safari, then **Share → Add to Home Screen**. Home Screen apps keep their storage, and the app opens offline.
- **Android:** the same build in a [Capacitor](https://capacitorjs.com) wrapper (app id `app.skuldr.verdandi`). It needs [Android Studio](https://developer.android.com/studio), which brings the Android SDK and Java. Then `npm run android:apk` builds `app/android/app/build/outputs/apk/debug/app-debug.apk` to install on the phone, or `npm run android:open` opens the project in Android Studio. The installable web app also works on Android.

On first launch, connect the same repository in **☰ → Sync settings…** with a token (the desktop's, or a second one for the phone so each can be revoked alone). The first sync brings the documents down.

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
cd app; npm run lint; npm run typecheck; npm test; npm run build; npm run build:web
```

## How the AI works

- Models are reached through [`@norn-apps/ai-core`](https://github.com/spectralradiance/norns-kit/tree/main/packages/ai-core), which the Norn apps share, from the app's main process. There is no server and no open port.
- `app/src/main/aiBridge.ts` runs each task: it fills the prompt, tries the task's models in order, passes the answer to the window as it comes, and keeps the records. `aiProviders.ts` says which providers can be used now.
- The window never sees a key: it is only told whether one is set. The agent's tools run in the window, on the open files.

## License

[GPL-3.0-or-later](LICENSE). Forks and modified versions
you distribute must also be released under the GPL. An [additional permission](LICENSE-EXCEPTION)
allows distribution through app stores such as Apple's, as long as the source stays freely
available elsewhere. Contributions are accepted under the same terms. The Wiktionary data the app downloads
keeps its own terms (CC BY-SA and GFDL).
