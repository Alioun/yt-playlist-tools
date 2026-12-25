"""Static read-unit checks. This script imports no product code."""
import json
import pathlib
import re

root = pathlib.Path(__file__).resolve().parents[3]
production = ["read-port.ts", "read-parsers.ts", "read-gateway.ts", "live-reads.ts", "live-reads/www.ts", "live-reads/music.ts"]
for name in production:
    text = (root / "src/page" / name).read_text()
    for pattern in [r"\bconsole\s*(?:\.|\[)", r"\b(?:setInterval|setTimeout|requestAnimationFrame)\s*\(",
                    r"\b(?:MutationObserver|ResizeObserver|IntersectionObserver)\b", r"\b(?:fetch|XMLHttpRequest)\s*\(",
                    r"\b(?:localStorage|sessionStorage|indexedDB)\b", r"\b(?:chrome|browser)\s*\."]:
        assert not re.search(pattern, text), (name, pattern)
    assert "document.cookie" not in text, name
for name in ["read-parsers.ts", "read-gateway.ts", "live-reads.ts", "live-reads/www.ts", "live-reads/music.ts"]:
    assert not re.search(r'["\']read\.(?:config|player|music|navigation|target|location)', (root / "src/page" / name).read_text()), name
print(json.dumps({"check": "gateway-read-static-source", "status": "pass", "files": len(production), "limits": "forbidden API text checks only; no compiler or behavior evidence"}, separators=(",", ":")))
