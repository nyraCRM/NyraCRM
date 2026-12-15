"""Assemble the standalone reference pages from reviewed HTML chapters."""
import json
import re
import subprocess
from pathlib import Path
from html import escape

root = Path(__file__).resolve().parent
def check_route_inventory():
    app = root.parents[1] / "app"
    actual = {}
    method_pattern = r"^export (?:(?:async )?function|const) (GET|POST|DELETE|PUT|PATCH|HEAD|OPTIONS)\b"
    for route in (app / "api").rglob("route.ts"):
        actual["/" + route.parent.relative_to(app).as_posix()] = set(
            re.findall(method_pattern, route.read_text(), re.MULTILINE)
        )
    # Provider-specific routes are intentionally excluded from the public reference.
    omitted = ['/api/webhooks/lemlist', '/api/lemlist/database', '/api/lemlist/lists', '/api/lemlist/unsubscribes', '/api/cron/lemlist-poll', '/api/admin/backfill-lead-organisations', '/api/admin/backfill-leads', '/api/admin/backfill-lemlist-call-completion', '/api/admin/backfill-lemlist-phone', '/api/admin/backfill-lemlist-queue', '/api/admin/fix-lemlist-lead-owner']
    actual = {path: methods for path, methods in actual.items() if path not in omitted}
    inventory = (root / "content/api.html").read_text()
    documented = {
        path: set(methods.split(" / "))
        for methods, path in re.findall(r'<summary><span class="method">([^<]+)</span> <code>([^<]+)</code>', inventory)
    }
    missing = sorted(actual.keys() - documented.keys())
    stale = sorted(documented.keys() - actual.keys())
    methods = sorted(path for path in actual.keys() & documented.keys() if actual[path] != documented[path])
    if missing or stale or methods:
        raise SystemExit(f"Update API inventory. Missing routes: {missing}. Stale routes: {stale}. Method differences: {methods}.")


check_route_inventory()
subprocess.run(["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", str(root / "openapi.mjs")], check=True)
spec = json.loads((root / "dist/openapi.json").read_text())
chapter_sources = {"index": "overview", "guide": "guide"}
chapters = [
    ("index", "Overview", "Nyra CRM", "Follow a lead from the first conversation in Outreach to a closed opportunity in Deals. Your team and its AI agents work on the same records."),
    ("guide", "User guide", "Nyra user guide", "Start in Outreach with a new lead, plan your follow-up, and carry a qualified conversation into Deals."),
    ("relationships", "Relationships", "Record relationships", "Account → Contact → Opportunity: how Deals records nest, how leads convert, and where activity lives."),
    ("objects", "Custom objects", "Custom objects", "Create a shared list in Deals, choose a permanent object key and check who can add or rename records."),
    ("deploy", "Self-host", "Self-host Nyra", "Set up your workspace, configure scheduled jobs and verify your deployment."),
    ("integrations", "Integrations", "Set up integrations", "Connect each vendor and verify its first run."),
    ("api", "API reference", "HTTP API reference", "Find the method, credentials and request format for each route on your CRM deployment."),
    ("mcp", "Connect agents", "Connect AI agents to Nyra", "Set up Grok Build, ChatGPT, Claude, Muse Code, or Hermes Agent and run your first CRM tool."),
    ("hooks", "Webhooks", "Webhooks", "Bring leads and provider events into Nyra, or send record changes to a system your team uses.")
]
for slug, label, title, intro in chapters:
    source = chapter_sources.get(slug, slug)
    body = (root / "content" / (source + ".html")).read_text()
    if slug == "api":
        operations = []
        for path, methods in spec["paths"].items():
            for method, operation in methods.items():
                lines = "".join(f"<li><code>{status}</code> {escape(response['description'])}</li>"
                                for status, response in operation["responses"].items())
                request = operation.get("requestBody", {}).get("content", {}).get("application/json", {})
                example = request.get("example")
                sample = ""
                if example is not None:
                    sample = "<p>Example request body</p><pre><code>" + escape(json.dumps(example, indent=2)) + "</code></pre>"
                description = operation.get("description")
                note = f"<p>{escape(description)}</p>" if description else ""
                operations.append(f'<details id="contract-{operation["operationId"]}"><summary>'
                                  f'<span class="method">{method.upper()}</span> <code>{path}</code> <span>{escape(operation["summary"])}</span></summary>'
                                  f'{note}{sample}<ul>{lines}</ul></details>')
        body = ('<h2 id="openapi">Integration contract</h2>'
                '<p><a href="openapi.json" download>Download OpenAPI 3.1 JSON</a> and import it into an OpenAPI client. '
                'Set the server to your CRM origin. The specification covers the general-purpose lead API and MCP transport. '
                'The full route inventory follows below.</p>' + "".join(operations) + body)

    anchors = []
    def heading(match):
        level, attrs, name = match.groups()
        ident = re.search(r'id="([^"]+)"', attrs)
        anchor = ident[1] if ident else re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        anchors.append((anchor, name))
        if slug == "api":
            level = "2"
        return f'<h{level} id="{anchor}">{name}</h{level}>'
    body = re.sub(r'<h([23])([^>]*)>([^<]+)</h[23]>', heading, body)
    known = {key for key, *_ in chapters}
    def page_href(current, target, fragment=""):
        if current == "index":
            path = "./" if target == "index" else f"{target}/"
        elif target == "index":
            path = "../"
        elif target == current:
            path = "./"
        else:
            path = f"../{target}/"
        return path + (f"#{fragment}" if fragment else "")
    def rewrite_link(match):
        target, fragment = match.group(1), match.group(2) or ""
        if target not in known:
            return match.group(0)
        return f'href="{page_href(slug, target, fragment)}"'
    body = re.sub(r'href="([a-z0-9-]+)\.html(?:#([^"]*))?"', rewrite_link, body)
    asset = "" if slug == "index" else "../"
    body = body.replace('href="openapi.json"', f'href="{asset}openapi.json"')
    nav = "".join(f'<a href="{page_href(slug, key)}"' + (' aria-current="page"' if key == slug else '') + f'>{text}</a>' for key,text,*_ in chapters)
    contents = "".join(f'<a href="#{anchor}">{name}</a>' for anchor,name in anchors)
    filter_ui = ""
    if slug in ("api", "mcp"):
        noun = "endpoints" if slug == "api" else "tools"
        filter_ui = f'<div class="filter" hidden><label for="query">Filter {noun}</label><input type="search" id="query" placeholder="Search {noun}"><output aria-live="polite"></output></div>'
    page = f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="{escape(intro)}"><link rel="icon" href="{asset}nyra-mark.svg"><link rel="stylesheet" href="{asset}docs.css"><title>{title} · Nyra Documentation</title><script src="{asset}docs.js" defer></script></head>
<body><a class="skip" href="#main">Skip to content</a><header><div class="bar"><a class="brand" href="{page_href(slug, "index")}"><img alt="" src="{asset}nyra-mark.svg">NYRA <small>Documentation</small></a><button hidden aria-controls="chapters" aria-expanded="false">Chapters</button><nav id="chapters" aria-label="Documentation">{nav}</nav></div></header>
<div class="layout"><aside class="rail"><h2>On this page</h2><nav aria-label="On this page">{contents}</nav></aside>
<main id="main"><div class="mast"><h1>{title}</h1><p>{intro}</p></div>{filter_ui}<article>{body}</article></main></div><footer><span>Nyra Documentation</span><a href="#main">Back to top</a></footer></body></html>'''
    if slug == "index":
        destination = root / "dist" / "index.html"
    else:
        destination = root / "dist" / slug / "index.html"
        destination.parent.mkdir(parents=True, exist_ok=True)
        legacy = root / "dist" / f"{slug}.html"
        if legacy.exists():
            legacy.unlink()
    destination.write_text(page)

(root / "dist" / ".nojekyll").write_text("")
