# Personal site of Emmanouil (Manos) Lantzourakis

Static site, no build step, no external requests. Files: `index.html`, `404.html`,
`assets/css/style.css`, `assets/js/theme.js` (theme toggle, copy button), `assets/js/hero-descent.js`
(the loss landscape behind the whole page: a random loss surface drawn as a slowly turning WebGL terrain
on a fixed full screen canvas. Scrolling glides the camera from an overview down to the lowest point,
so the contact section ends on the valley floor. It can be dragged to orbit outside the text panels;
a click, a tap, the "Drop a ball" button or hovering a project starts SGD, momentum and Adam from one
point on the same noisy gradients, and the legend under the hero shows each one's loss. Each ball shows
its final loss when it stops, and a line under the legend keeps the visitor's best. The camera stops at a
different spot for each section (a ridge, a slope, another valley) and ends on the floor. No section names
or other text on the map (owner, Dec 2026). A small CV flag (keyboard reachable) stands
in the second lowest minimum. On load the terrain rises, then the name fades in (theme.js adds `intro`).
"Save image" draws the current view with the name as a PNG (share sheet on phones). The header pause
button stops the turning and the races that start by themselves (WCAG 2.2.2), remembered in localStorage.
Under reduced motion, without WebGL or on a slow device it draws the same surface as a flat contour map), `assets/fonts/`, `assets/img/`, `cv/`.
All internal paths are relative (no leading slash) so the site works at any base URL.

## Design tokens (`:root` in assets/css/style.css)

Light is a printed loss landscape figure, dark is the same plot at night with the minima glowing.

| token  | light   | dark    |
|--------|---------|---------|
| bg     | #F3F5F8 | #0D1522 |
| text   | #131C2E | #E6ECF4 |
| muted  | #526073 | #95A3B8 |
| rule   | #DCE2EA | #1F2C40 |
| accent | #17698A | #7FD4C1 |

The hero canvas reads `--land-ramp` (colours from the minima to the peaks), `--land-line` and
`--land-fill` (alphas), and `--opt-sgd`, `--opt-momentum`, `--opt-adam` (also used by the legend).

Dark mode follows `prefers-color-scheme`; the toggle sets `data-theme` on `<html>` and stores it in localStorage.
Fonts, self-hosted woff2 (OFL), trimmed to latin: Archivo (wide grotesk, wdth 100 to 125, wght 550 to 800)
for the name, headings and small UI; Source Serif 4 (text optical size, wght 400 to 600) for reading.
Body 18px, line-height 1.65, content width 680px, section headings in a left rail above 960px.
Accent only on links, the toggle and small details. Sections sit on see through panels (`--panel`,
1px `--rule` border, 12px radius) so the text stays readable over the landscape. No shadows, no
gradients on panels. The hero text sits on a soft clearing (`.hero::before`, `--halo`).
Small text over the landscape has a tight four step halo; measured contrast is at least 4.5:1 against
the pixels behind it in both themes. The only motion is the landscape. Under prefers-reduced-motion each race is drawn complete,
with no animation, and the button still works.

## Section order (keep it)

Hero (photo, name, headline, sub-line, icon links) > About > Research > Projects >
Education & experience > Outside research > Contact > footer.

## Copy rules

- Only facts the owner has supplied. Never invent titles, dates, numbers, results, links or skills. Leave a gap rather than guess.
- Plain first person, short sentences. No buzzwords (passionate, cutting-edge, leverage). No dashes in prose, no middle dot strings.
- Career-neutral: never say he is looking for a PhD or a job. No phone number anywhere.
- Research section: no thesis title, no results, numbers, plots or code link. Supervisor names are allowed (owner, Dec 2026).
- Facts and wording come from the owner's Agent room (facts.md Verified, D18 answers). Public means no thesis numbers.
- No neuro framing (owner, Dec 2026). Do not call him a NeuroAI or brain inspired researcher, and keep biology imagery out of the design. The thesis text is DCNN's paragraph with the owner's CV updates of 20 Dec 2026
  (attention and feed forward layers, fused Triton kernels, test protocol). Change it only from his own CV or word.
- No library line until his co supervisor says yes.

## How to

- **Swap the CV:** replace `cv/Lantzourakis_CV.pdf`, keeping the file name. Every CV link points there. The site copy is a public
  version of the owner's own CV: same layout and wording, minus the phone number, thesis numbers, MSc thesis title and the
  "brain inspired" interest. Then update "Last updated".
- **Add a project:** copy an `<article class="project">` block in `index.html`: linked `<h3>`, a 1 to 2 sentence `<p>`, then `<p class="tags">` with tags separated by ` · `. Newest first.
- **Update "Last updated":** edit the footer line in `index.html` and `404.html`, and `<lastmod>` in `sitemap.xml`.
- **Change the photo:** square head-and-shoulders crop, eyes about a third from the top. Export `photo-400.webp`, `photo-800.webp` and `photo-800.jpg` to `assets/img/` and regenerate `og-image.png` (1200 x 630, name, headline, photo, site colours).
- **Change the site URL:** it appears in `index.html` (canonical, og:url, og:image, twitter:image, JSON-LD url and image), `robots.txt` and `sitemap.xml`. Change all of them together.
- **Check before committing:** `python scripts/check.py` (links resolve, one h1, no duplicate ids, page weight under 300 KB excluding the CV).
- **Screenshots:** `python -m http.server`, then Playwright at 390px and 1280px in light and dark. Save to `screenshots/` (gitignored).

Commit messages: short and plain.
