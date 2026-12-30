# Try terminal previews

Extract this folder and open a Terminal Canvas terminal in it. Print the four paths in a row.

**PowerShell**

```powershell
Write-Output './preview-chart.png', './preview-clip.mp4', './preview-notes.md', 'https://raw.githubusercontent.com/yutigi/TerminalCanvas/main/docs/announcements/terminal-previews/preview-chart.png'
```

**Bash or zsh**

```sh
printf '%s\n' ./preview-chart.png ./preview-clip.mp4 ./preview-notes.md https://raw.githubusercontent.com/yutigi/TerminalCanvas/main/docs/announcements/terminal-previews/preview-chart.png
```

Click each path to open its preview. Press Escape to return to the terminal. The direct image URL needs an internet connection.
