# Prints two labels with the image paths hidden in the links, the way Codex shows generated images.
$e = [char]27
'Generated two sketches:'
foreach ($name in 'hills-dawn', 'hills-noon') {
    $uri = ([uri](Join-Path $PSScriptRoot "$name.png")).AbsoluteUri
    "  - $e]8;;$uri$e\$name$e]8;;$e\"
}
