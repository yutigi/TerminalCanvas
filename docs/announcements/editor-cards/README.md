# Try editor cards

Extract this folder and open a Terminal Canvas terminal in it. The steps use [Node.js](https://nodejs.org) to run the sample, but any text file works.

1. Run `node greeting.js`.
2. Click the **Open file** button (`<>`) beside the folder in the terminal's header, and choose `greeting.js`. The dialog starts in the terminal's folder, and the card opens beside the terminal.
3. Add `fr: 'Bonjour',` below the other greetings. The dot after the file's name marks unsaved changes. Press **Ctrl + S** (**Command + S** on macOS) to save, then run `node greeting.js fr`.
4. Leave a change unsaved and add a line from the terminal, as an agent would: `echo "// Added in the terminal" >> greeting.js` in Bash or zsh, or `Add-Content greeting.js '// Added in the terminal'` in PowerShell. The card tells you that the file changed: keep your version, or reload the one on disk.

**Ctrl + F** finds and replaces. **Ctrl + Shift + E** returns to the canvas, and **Enter** goes back into the selected file. You can also open a file from the toolbar on the left of the canvas, or by right-clicking empty canvas space.
