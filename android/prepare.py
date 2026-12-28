"""Generate the Android asset entry point from the shared timetable UI."""
from pathlib import Path
import re
import sys

assets = Path(sys.argv[1])
entry = assets / "index.html"
html = entry.read_text(encoding="utf-8")
for script in ["native", "desktop-bridge", "project-yandex"]:
    html, removed = re.subn(r'<script src="' + script + r'\.js[^"]*"></script>', "", html)
    assert removed == 1, script
    (assets / (script + ".js")).unlink()
html = html.replace("</head>", '<link rel="stylesheet" href="mobile.css"></head>')
html = html.replace("</body>", '<script src="mobile.js"></script><script src="phone-layout.js"></script><script src="phone-panels.js"></script><script src="phone-yandex.js"></script></body>')
entry.write_text(html, encoding="utf-8")
