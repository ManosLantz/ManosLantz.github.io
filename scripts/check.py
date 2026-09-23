"""Static checks for the site: links resolve, one h1, no duplicate ids, page weight.

Run from the repo root:  python scripts/check.py
"""
import os
import re
import sys
import urllib.parse
import urllib.request
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = ["index.html", "404.html"]
UA = "Mozilla/5.0 (site link checker)"


class Collector(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links, self.ids, self.h1 = [], [], 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "h1":
            self.h1 += 1
        if a.get("id"):
            self.ids.append(a["id"])
        for key in ("href", "src"):
            if a.get(key):
                self.links.append((tag, a[key]))
        if a.get("srcset"):
            for part in a["srcset"].split(","):
                self.links.append((tag, part.strip().split()[0]))
        if tag == "meta" and a.get("content", "").startswith("http"):
            self.links.append((tag, a["content"]))


def check_external(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception as e:  # noqa: BLE001
        return f"error: {e.__class__.__name__}"


def main():
    ok = True
    external = {}
    for page in PAGES:
        path = os.path.join(ROOT, page)
        with open(path, encoding="utf-8") as f:
            html = f.read()
        c = Collector()
        c.feed(html)
        print(f"== {page}: {len(c.links)} links, {c.h1} h1, {len(c.ids)} ids")
        if c.h1 != 1:
            ok = False
            print(f"  FAIL: expected one h1, found {c.h1}")
        dupes = {i for i in c.ids if c.ids.count(i) > 1}
        if dupes:
            ok = False
            print(f"  FAIL: duplicate ids: {sorted(dupes)}")
        for tag, link in c.links:
            if link.startswith(("http://", "https://")):
                if "schema.org" in link:  # JSON-LD context, not a page link
                    continue
                external.setdefault(link, []).append(page)
                continue
            if link.startswith("mailto:"):
                if not re.fullmatch(r"mailto:[^@\s]+@[^@\s]+\.[a-z]+", link):
                    ok = False
                    print(f"  FAIL: odd mailto {link}")
                continue
            if link.startswith("#"):
                frag = link[1:]
                if frag and frag not in c.ids:
                    ok = False
                    print(f"  FAIL: fragment #{frag} has no matching id")
                continue
            if link.startswith("/"):
                ok = False
                print(f"  FAIL: root-relative path (must be relative): {link}")
                continue
            target = urllib.parse.unquote(link.split("#")[0].split("?")[0])
            if target in ("", "./"):
                target = "index.html"
            full = os.path.normpath(os.path.join(os.path.dirname(path), target))
            if not os.path.isfile(full):
                ok = False
                print(f"  FAIL: missing file for <{tag}> {link}")
    # CSS url() references
    css_path = os.path.join(ROOT, "assets", "css", "style.css")
    with open(css_path, encoding="utf-8") as f:
        for url in re.findall(r'url\("([^"]+)"\)', f.read()):
            full = os.path.normpath(os.path.join(os.path.dirname(css_path), url))
            if not os.path.isfile(full):
                ok = False
                print(f"  FAIL: css url() missing: {url}")
    print("== external links")
    for url, pages in sorted(external.items()):
        if "manoslantz.github.io" in url:
            print(f"  skip (own site, checked after deploy): {url}")
            continue
        status = check_external(url)
        flag = "ok" if status in (200, 301, 302, 303) else "CHECK"
        print(f"  {flag:5} {status}  {url}")
    # Page weight of what a first visit loads (excluding the CV).
    files_1x = ["index.html", "assets/css/style.css", "assets/js/theme.js", "assets/js/network.js", "assets/js/hero-net.js", "assets/fonts/Inter-latin.woff2",
                "assets/fonts/SourceSerif4-latin.woff2", "assets/img/photo-400.webp", "favicon.svg"]
    files_2x = files_1x[:-2] + ["assets/img/photo-800.webp", "favicon.svg"]
    sizes = {f: os.path.getsize(os.path.join(ROOT, f)) for f in set(files_1x + files_2x)}
    print("== page weight (bytes)")
    for f in files_1x:
        print(f"  {sizes[f]:>7}  {f}")
    total1 = sum(sizes[f] for f in files_1x)
    total2 = sum(sizes[f] for f in files_2x)
    print(f"  total at 1x: {total1/1024:.1f} KB; at 2x (800px photo): {total2/1024:.1f} KB; limit 300 KB")
    if max(total1, total2) > 300 * 1024:
        ok = False
    print("PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
