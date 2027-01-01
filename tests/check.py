"""Reject unexpected requests in browser suites, including failure and recovery paths."""
from pathlib import Path
from urllib.parse import urlparse, parse_qsl
from playwright.sync_api import Browser
import re
import runpy
import sys

root = Path(__file__).resolve().parent.parent
new_context = Browser.new_context
unexpected = []

def allowed(key, value):
    return (key == "tool" and value in tool_names) or (key == "v" and "?v=" + value in markup)


markup = (root / "index.html").read_text(encoding="utf8")
tool_names = (root / "app.js").read_text(encoding="utf8").split("const deepLinks={")[1].split("};")[0]


tool_names = set(re.findall(r"(?:^|,)'?([a-z-]+)'?:",tool_names))


def check(req):
    url = urlparse(req.url)
    if url.scheme in ("about", "blob", "data"):
        return
    path = url.path
    # Only GETs for static files and tools. Never record request bodies or query values.
    if (url.hostname not in ("127.0.0.1", "localhost") or req.method != "GET"
            or req.post_data_buffer or any(not allowed(k,v) for k,v in parse_qsl(url.query))
            or (path != "/" and not (root / path.lstrip("/")).is_file())):
        unexpected.append((req.method, req.resource_type))

def observed(self, *args, **kwargs):
    ctx = new_context(self, *args, **kwargs)
    ctx.on("request", check)
    return ctx

if __name__ == "__main__":
    Browser.new_context = observed
    for suite in sys.argv[1:]:
        print("Running", suite, flush=True)
        runpy.run_path(str(root / "tests" / (suite + ".py")), run_name="__main__")
        assert not unexpected, unexpected
