# Try image thumbnails

Extract this folder and open a Terminal Canvas terminal in it.

**PowerShell 7 or Windows PowerShell**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\print-links.ps1
```

The script prints two labels with the image paths hidden in the links, the way Codex shows generated images.

**Bash or zsh**

```sh
printf '%s\n' ./hills-dawn.png ./hills-noon.png
```

A thumbnail of each image appears near its link or path. Click one to enlarge it, and press Escape to return to the terminal.

To read files only when you click, open **Settings › Preview shortcuts** and turn off **Show thumbnails of local images**.
