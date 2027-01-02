# Try Markdown notes

Create a sticky note, copy the text from [sample-note.md](sample-note.md) into it, and
press Escape. The note displays formatted Markdown: headings, bold and italic,
strikethrough, lists, inline code, fenced code blocks, and links. Double-click the
note again to edit its raw source. Text labels render the same subset.

The sample also shows how media and links work:

- **Images and video** load from files on this computer: an absolute path, a `~/`
  path, or a path relative to the Terminal Canvas app folder. Wrap paths with
  spaces in angle brackets. A video reference shows a play chip; clicking it opens
  the clip in the preview dialog.
- **Remote https images and clips** load only with *Settings › Preview shortcuts ›
  Include web media shortcuts* turned on. Images then load as soon as the note is
  shown; clips wait for a click. With it off, a note shows a link instead of
  fetching anything.
- **Large images** are not loaded automatically. The note shows their description;
  click it to open the image.
- **In a browser client**, remote media appears as links, and files on the computer
  are marked as available in the desktop app only.
- **Links** open in the system browser. `mailto:` and other schemes stay text.

Anything else a note contains — including raw HTML — is shown as literal text.