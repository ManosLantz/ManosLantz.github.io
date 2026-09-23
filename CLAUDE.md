# Personal site of Emmanouil (Manos) Lantzourakis

Static site, no build step, no external requests. Files: `index.html`, `404.html`,
`assets/css/style.css`, `assets/js/theme.js` (theme toggle, copy button), `assets/js/network.js`
(the interactive dendritic-layer diagram in Research), `assets/js/hero-net.js` (the drifting particle
network behind the hero), `assets/fonts/`, `assets/img/`, `cv/`.
All internal paths are relative (no leading slash) so the site works at any base URL.

## Design tokens (`:root` in assets/css/style.css)

| token  | light   | dark    |
|--------|---------|---------|
| bg     | #FAFAF7 | #111316 |
| text   | #1B1B1B | #E7E6E3 |
| muted  | #5E6166 | #A0A4AA |
| rule   | #E4E2DC | #2A2E33 |
| accent | #1F5C99 | #8DB8E8 |

Dark mode follows `prefers-color-scheme`; the toggle sets `data-theme` on `<html>` and stores it in localStorage.
Fonts, self-hosted woff2 (OFL): Source Serif 4 600 for the name and h2s, Inter 400/600 for everything else.
Body 17px, line-height 1.6, one column, content width 680px. Accent only on links, the toggle and small details.
No cards, no shadows. The only motion is link hover, the diagram's hover highlight and the hero particle field,
which draws a still frame under prefers-reduced-motion. Sections are separated by space plus a thin rule.

## Section order (keep it)

Hero (photo, name, headline, sub-line, icon links) > About > Research > Projects >
Education & experience > Outside research > Contact > footer.

## Copy rules

- Only facts the owner has supplied. Never invent titles, dates, numbers, results, links or skills. Leave a gap rather than guess.
- Plain first person, short sentences. No buzzwords (passionate, cutting-edge, leverage). No em dashes.
- Career-neutral: never say he is looking for a PhD or a job. No phone number anywhere.
- Research section: no thesis title, no supervisor names, no results, numbers, plots or code link.

## How to

- **Swap the CV:** replace `cv/Lantzourakis_CV.pdf`, keeping the file name. Every CV link points there. Then update "Last updated".
- **Add a project:** copy an `<article class="project">` block in `index.html`: linked `<h3>`, a 1 to 2 sentence `<p>`, then `<p class="tags">` with tags separated by ` · `. Newest first.
- **Update "Last updated":** edit the footer line in `index.html` and `404.html`, and `<lastmod>` in `sitemap.xml`.
- **Change the photo:** square head-and-shoulders crop, eyes about a third from the top. Export `photo-400.webp`, `photo-800.webp` and `photo-800.jpg` to `assets/img/` and regenerate `og-image.png` (1200 x 630, name, headline, photo, site colours).
- **Change the site URL:** it appears in `index.html` (canonical, og:url, og:image, twitter:image, JSON-LD url and image), `robots.txt` and `sitemap.xml`. Change all of them together.
- **Check before committing:** `python scripts/check.py` (links resolve, one h1, no duplicate ids, page weight under 300 KB excluding the CV).
- **Screenshots:** `python -m http.server`, then Playwright at 390px and 1280px in light and dark. Save to `screenshots/` (gitignored).

Commit messages: short and plain.
