# The year story's backlight: diagnosis, research, design

The year story (`src/pages/Story.tsx`) lights every scene from behind. This file records why the first backlight looked
wrong, how other apps build ambient backgrounds, and what the rebuild takes from them.

> Superseded in 0.18.1: the story now has one lava lamp fixed behind every scene (`src/Backlight.tsx`, `paintLava` in
> `src/ambient.ts`), easing between scenes' grounds and colours. Variants A–C below are gone. No CSS blur: WebKitGTK
> drops a blurred layer of fullscreen size, so the canvas is drawn a pixel per 24 CSS pixels and stretched.

## 1. What the backlight is, and what it is not

**There is no image.** The story's scenes are data pictures: a treemap of category colours, income and expense bars,
the score's tier squares, one category's icon in its own colour, a grid of days. The old backlight took one CSS colour
per scene (`aura`: a warm beige, income green, expense red, a tier colour or the top category's colour) and drew it
as two radial gradients in a layer behind the scene's stage (`.story-glow` in `src/index.css`), only where the ground
is dark.

So "light spilling out of the story's image" maps here to light in the colours the scene's own picture shows, coming
from where that picture is. The closest equivalent of YouTube's "the image itself, tiny and blurred" (variant C) is the
picture's coloured boxes read back from the page into a tiny canvas.

## 2. Diagnosis of the old backlight

Captured from the real page (sample account, `scripts/help-shots/sample.ts`) in headless Chromium and in off-screen
WebKitGTK 2.54, the desktop app's engine on Linux; 1280×800 and 390×844, light and dark, plus test colours on the two
scenes lit in a category's colour. Frame times under 4× CPU throttling with software GL.

| What you see | Root cause | Evidence |
| --- | --- | --- |
| **Grey, cold or harsh colour** | One colour per scene, chosen by meaning or by spend, never scored. Lightness forced to 0.66 and chroma doubled (`oklch(from var(--aura) 0.66 calc(c * 2) h)`), with no cap and no special case for neutrals. | The categories scene glows slate (#64748b, Rent, 48 % of spending) over amber and orange tiles. Near-black, near-white and grey categories give a grey glow. #ff0033 asks for chroma ≈ 0.5, about twice what sRGB can show, and clips to neon. `transparent` gives no light at all. A nine-colour treemap lights in one colour. |
| **A spotlight, not ambient light** | The colour hints (35 %, 30 %) make the falloff p^0.66 and p^0.58: infinitely steep at the centre, still sloped where each ellipse ends. Sized in % of the stage and centred at 50 % 54–58 %, while the content is left-aligned. | A hot point at the centre (luma 49 → 56.5 within 40 px on the cover), faint rims where the ellipses end. On a phone the core is 133 × 338 px: a vertical pillar. On the top category the light sits between the icon and the name, behind neither. |
| **Light cut by the scene's edge; scenes arrive dark** | The glow fills each scene's sticky stage to its edges. Its opacity goes 0 → 1 over the first 40 % of the scene's progress and its scale 0.6 → 1, both tied to the scroll. | Scrolling from "kept" to "rhythm" in dark mode, the green ellipse is sliced by a straight horizontal line as the next section (same ground colour) slides over it; the next scene arrives unlit and grows a spotlight as you scroll. |
| **Banding on Linux** | WebKitGTK does not dither gradients. The noise mask multiplies the glow's own alpha (0.79–1.0), so the dither fades out with the glow, exactly in the dark tail where 8-bit steps show. The mask also scales with the layer, so the grain zooms during the entrance. | WebKitGTK: 0.22–0.39 levels of pixel-to-pixel grain (Chromium, which dithers on its own: ~1.1), bands up to 96 px wide, 7 % of columns one flat value. |
| **Light and dark don't match** | Only dark grounds are lit; there is no tint for light ones. | In light mode 9 of the sample's 14 scenes have no light at all. In dark mode the top category (the giant icon, the most picture-like scene) sits on a light band and gets none. |
| **No life at rest** | Nothing moves except the scroll-linked scale and opacity, linear in progress. | Static between scrolls. |
| **No transitions** | Each scene has a fixed colour; nothing blends one scene's light into the next. (So there is no sRGB interpolation through grey either: there is no interpolation at all.) | Amber → green → amber → slate, with a cut between each. |

Not at fault:

- **Performance.** Nothing animates at rest: 0 dropped frames in 10 s. During six scene-to-scene scrolls the page drops
  15 frames (worst 67 ms on desktop, 83 ms on a phone-sized window), and exactly the same 15 with the glow hidden: the
  page re-renders every scene when the current-scene index changes, one long task per switch. That is the page, not
  the light.
- **Blur.** There is none, so none per frame.
- **Text contrast.** At the brightest pixel of the glow, body text keeps at least 8.7:1 in every scene, 12:1 on the
  cover.

## 3. How others build ambient backgrounds

From engineering posts, teardowns, docs and open-source code, read in December 2026. Nothing was decompiled. AMLL
(AGPL-3.0) and Telegram (GPL) were read for technique only; no code from any source is in this project. "≈" marks a
figure from one third-party reconstruction or an observation, not from the vendor.

| App | Colour source and extraction | Colours | Blur, resolution | Motion | On content change | Overlays | Performance |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Apple Music** (iOS/macOS player, lyrics) | The artwork's own pixels; several twisted copies. API ships precomputed `bgColor` (the image's average background) and `textColor1–4` per artwork. | Whole image | Metal Gaussian blur (`MPSImageGaussianBlur`), size unknown | Copies turn slowly | Unknown | Unknown | Metal |
| **Apple Music web** (`LyricsScene`, ≈) | 4 square copies of the artwork, 125/80/50/25 % of the width | Whole image | Twist −3.25 rad → Kawase blurs 5…80 → saturation ×2.75 (Pixi) | One turn per ≈70/26/35/52 s, alternating; two smallest orbit at 25 % width | Unknown | None | 15 fps cap, low-power GPU, honours reduced motion |
| **AMLL** (web recreation, AGPL) | Cover → 32×32, contrast/saturation ×3/brightness 0.75; or 4 colours by k-means at 64 px | Image / 4 | CPU box blur r=2 ×4 on 32 px; texture on a fixed bicubic mesh | Texture turns 0.2 rad/s (~31 s/turn) about an off-centre pivot | 500 ms easeInOutSine crossfade; colour version: 1 s in OkLab | Edge darkening to 60 %, ±0.5/255 dither | 30 fps gate, 0.75 × DPR, static mode, `contain: strict` |
| **Spotify** (web, desktop) | Server-side: `colorRaw/Dark/Light` per cover | 1 | None | None | `background .5s cubic-bezier(.3,0,.4,1)` (1 s on Home); headers snap | `linear-gradient(#0009, base)` over 232–256 px; eased 11-stop scrim; radial vignette; 300 px feTurbulence grain at .05, only on <8-bit screens | Static gradients, gradients `in oklch` behind `@supports` |
| **YouTube Music** | Cover colour, server-side `darkColorPalette`; favours muted shades (≈ OKLCH L .18–.27, C ≤ .03 for grounds) | 1–4 | Client blur flag | None | Unknown | Colour 80 % α → 30 % at ⅓ → #0f0f0f | Server palettes |
| **YouTube Ambient** (web) | Storyboard thumbnails, not the live video | Whole image | Two 110×75 canvases stretched to the player, wrapper `scale(1.5, 2)`; canvas filter, else CSS `blur(40px)` | Crossfade A/B every ~5–10 s | Opacity crossfade; fade to black at the end | None | Low-end devices get a single colour-temperature tint |
| **Ambient light for YouTube** (extension, MIT) | Video frames | Whole image | WebGL at 128 px short side with mipmaps; blur baked once per frame at half size | Follows the video | Optional frame blending, flicker reduction (`(1−d³)` luma weight) | Edge fade p^0.71 from 15 % in; deband: 250 px 16-bit noise PNG at 3–9/255 α, `overlay` on OLED so black stays black | Draws on new frames only, drops to 1 or 0.2 fps on static video, pauses off-screen and hidden |
| **Philips Ambilight / Hyperion** | Average of the screen strip next to each LED zone (8 % height, 5 % width) | 1 per zone | n/a | Follows the picture | Linear smoothing 150–200 ms; on/off hysteresis in dark scenes | n/a | 25 Hz |
| **Plex UltraBlur** | 4 corner colours computed on the server at library scan (≈ dark: L ≤ .2–.4, saturation ≥ .6) | 4 | Gradient between corners; server image with `noise=1` "to reduce banding" | None known | Unknown | Noise | Precomputed |
| **Telegram** backgrounds (GPL, described) | 3–4 chosen colours on 8 anchor points | 3–4 | Field weight (0.9−d)⁴ through a slight swirl, rendered at 50–80 px and stretched; photo wallpapers: long side 450 px, stack blur r=12 | The colours step one anchor per message | 500 ms cubic-bezier(.33,0,0,1) | None | Precomputed frames, tiny bitmaps |
| **Android media player** (AOSP, Apache-2.0) | Artwork → Celebi quantizer → Material `ColorScheme` | 2 accents | Centre-cropped artwork, no blur | Turbulence-noise shimmer (3D simplex luma matte, SCREEN) for 7.5 s after play only | Colours animate 333 ms in linear light; artwork crossfades 333 ms | Radial scrim: accent at tone 30, 25 % α centre → 100 % edges; ±1/255 dither | Shader only on events |
| **Material Score** (Apache-2.0) | score = 70·share + (C−48)·(0.1 below 48, 0.3 above), HCT chroma; drops C < 5 and share ≤ 1 %; de-duplicates hues 90° → 15° apart | ≤ 4 | n/a | n/a | n/a | n/a | n/a |
| **Stripe** homepage (WebGL) | 4 CSS colour variables | 4 | Vertex-shaded noise plane, no blur | Simplex noise, shapes morph over ~10–20 s | n/a | None | Pauses while scrolling, frame step capped at 66 ms |

Quick scan, only what is worth taking: Steam ships a pre-blurred **192×62** hero image and lets the client stretch it;
Spotify Wrapped sized blur as a share of the shape (80 % large, 40 % small) and made shade carry magnitude; Pocket
Casts paints the podcast colour at 20 % over black; SoundCloud's placeholders are 12 muted two-colour gradients; iOS
Lock Screen and Apple Podcasts blur the art behind the player; Netflix, Xbox and PS5 echo the hero art's colours behind
the home screen (method unpublished). Nothing technical is published for Calm, Headspace, Endel, WhatsApp, Snapchat,
Instagram's two-shade fill, Tidal, Deezer, Amazon Music, Audible or Apple Books and tvOS.

### What we steal

1. **A tiny source, blurred once, stretched by the compositor** (YouTube 110×75, Steam 192×62, AMLL 32 px, Telegram
   50–80 px): every variant paints a canvas of 64–96 px and lets the GPU scale it up. WebKitGTK and WKWebView have no
   canvas `filter`, so the one blur that is needed (variant C) runs on the CPU over a few thousand pixels, once, like
   AMLL's box blur. No CSS `filter: blur()` anywhere.
2. **Overscan** (YouTube's 1.5 × 2 wrapper): the light's box reaches 1.5× past the stage, so no blur edge or rotated
   corner ever shows.
3. **Score, don't average** (Material Score): each scene hands over the colours its picture shows with their share
   (categories by spending, tiers by months, income against spending); chroma and share pick the order, neutrals
   only count when nothing else is there, near-duplicate hues are dropped.
4. **Clamp per role** (YouTube Music's muted darks, Plex's dark corners, Android's tone-30 scrim): glows on dark grounds
   at OKLCH L 0.28–0.5 with capped chroma; light grounds get a pale tint near the paper's own lightness.
5. **Slow layers on periods that never line up** (Apple web 26/35/52/70 s, AMLL ~31 s): 29, 31, 37 and 43 s, sine
   easing, a few degrees of turn, a 1.00–1.06 breath, transforms only, so the compositor runs them.
6. **Blend palettes in OkLab** (AMLL 1 s, Android 333 ms in linear light, Telegram's 500 ms ease): 800 ms,
   ease-in-out, from whatever is on screen.
7. **Always-on grain, `overlay` so black stays black** (Ambient light for YouTube, Spotify's tile, Plex's `noise=1`,
   AMLL's dither): a static noise tile over the light, never scaled with it.
8. **An eased edge fade** (the extension's p^0.71, Spotify's 11-stop scrim): the light fades out before the scene's top
   and bottom edges, so two scenes meet where neither is lit.
9. **Crossfade A/B canvases** (YouTube, AMLL, Kawarp): variant C draws a new picture into the hidden canvas and fades
   opacity only.
10. **Spend nothing when nobody is looking** (the extension, AMLL's static mode, Stripe): animations pause off-screen
    and stop under reduced motion.
11. **Contrast decided before drawing** (Apple's precomputed text colours): the lightness cap keeps body text at
    4.5:1 or better even where the light is brightest.

Not taken: twist and swirl warps, mesh warping and turbulence shaders (each needs WebGL for a gain the blobs mostly
give), frame blending and flicker reduction (our pictures don't change every frame), server-side palettes (ours come
from local data in well under a millisecond per scene).

Sources: blog.youtube (ambient mode design, 2022); dev.to/cultureamp "The YouTube glowy effect"; southcla-ws.vercel.app
(colour blur teardown); github.com/WesselKroos/youtube-ambilight; github.com/amll-dev/applemusic-like-lyrics;
github.com/better-lyrics/kawarp; aadishv.dev/music; developer.apple.com/documentation/applemusicapi/artwork;
spicetify.app docs (GraphQL `extractedColors`); 9to5google.com (YouTube Music gradient, 2023-12-12);
github.com/material-foundation/material-color-utilities (`score.ts`); android.googlesource.com/platform/frameworks/base
(SystemUI media, `turbulencenoise`); github.com/LukasParke/plex-api-spec (UltraBlur); github.com/DrKLO/Telegram and
TelegramMessenger/Telegram-iOS (described only); spotify.design (2020 Wrapped); github.com/Automattic/pocket-casts-android.

## 4. Design

One component, `Backlight` (`src/Backlight.tsx`), in each scene's stage where `.story-glow` was; colour maths,
painting and the config live in `src/ambient.ts`.

**Why one light per scene, not one for the whole story.** Grounds alternate dark and light (paper, ink), so a single
fixed layer would have to glow and tint at once wherever a boundary crosses the screen. Each scene keeps its own
light, which is on before the scene arrives (no fade-up from nothing) and fades out before the scene's top and bottom
edges: two scenes meet where neither is lit, and a scroll or a swipe carries one light out and the next one in. Every
scene's palette is worked out when the story opens, so the next one is always ready.

**Colours.** A scene hands over what its picture shows, each colour with its share: the treemap's categories by
spending, the score's tiers by months, income against spending in the rhythm, the top category's icon colour. Scenes
without colour of their own (cover, habits, days, the receipt…) get a curated warm palette. Each colour is read through
a 1-px canvas (any CSS colour, theme variables included), converted to OKLCH, and scored like Material's Score:
`70 · share + (chroma − 48) · (0.1 or 0.3)` with chroma in HCT-like units (OKLCH C × 400). Neutrals (C < 0.05: grey,
slate, near-white, near-black, transparent) count only when nothing else is there; then the palette becomes a warm
grey. Hues within 20° of a chosen one are skipped; missing places are filled with neighbours of the chosen hues. On a
dark ground every colour is clamped to L 0.28–0.38 and C ≤ 0.12 (gamut-mapped by lowering chroma); on a light ground
it becomes a tint near the paper (L 0.955, C ≤ 0.035). The cap is set by the faintest body text, not the brightest:
the scenes' small labels are ink at 70 % opacity, and L ≤ 0.38 keeps them at 4.5:1 or better on any hue at full
strength (0.5, the first design, left them at 2.9:1; the unit test checks every 10° of hue).

**Variants** (switched live in development):

- **A, "Spotify / YouTube Music"**: a static canvas: the main colour's darker shade washes down from the top of the
  stage (on paper the tint itself: a darker tint is a grey band), and a wide, round glow sits behind the picture.
  Nothing moves.
- **B, "Apple Music / Plexamp"**: four colours as soft blobs around the picture, painted once into two 64-px canvases
  arranged differently. Each canvas turns a few degrees about the picture, breathes 1.00–1.06 and drifts a few %, on
  29/31/37/43 s sine loops, so the colours slide over each other and never visibly repeat.
- **C, "YouTube Ambient"**: the picture itself: once the scene has drawn it, its coloured boxes (tiles, bars,
  squares, the icon, the receipt) are read from the page into a 96-px canvas, clamped like the palette, box-blurred
  three times in linear light, saturated back up, and stretched over a box 1.5× the stage. Until then, and in scenes
  without a picture, it shows the palette. Each new picture crossfades in over the old one (two canvases). It breathes
  slowly.

**Shared.** The light's box overscans the stage 1.5×; an eased mask fades it out over the top and bottom 22 % of the
stage; a static fractal-noise tile blended with `overlay` dithers it (black stays black). Two details make the
grain neutral, both found in verification: the noise is rendered in sRGB (SVG filters default to linear light, which
centres the noise at 73 % grey, not 50 %), and the light's layer paints the scene's ground under the canvases (the
mask makes the layer an isolated group, and overlay over a see-through backdrop lays the noise down as plain grey;
together they had lifted the light's median about 2×). Palette changes in place
(data, settings) repaint through 800 ms of OkLab mixing. Animations are transforms only, pause while the scene is off
screen, and stop under reduced motion (the light stays, still). Nothing is blurred per frame and no canvas is bigger
than 96 px.

**Tunables** (`BACKLIGHT` in `src/ambient.ts`): variant, intensity, blur, saturation, lightness range, chroma cap, tint,
speed, grain, overscan, fade. In development a panel in the story's corner changes them live, remembers them across
reloads and copies them as JSON; `?backlight=a|b|c` picks a variant from the URL.

## 5. Verification

Harness: the story with the help screenshots' sample year, seeded into Dexie, `main` and this branch side by side
(Vite, Chromium headless shell over CDP; WebKitGTK 2.54 off screen for the desktop app's engine on Linux). Captures in
`docs/backlight/` (not committed: about 11 MB): each sheet has the old light in the top row, then A, B and C.

| Check | Before (main) | A | B | C |
| --- | --- | --- | --- | --- |
| Idle 10 s, desktop and phone | 60 fps, 0 dropped | 60 fps, 0 dropped | 60 fps, 0 dropped | 60 fps, 0 dropped |
| 6 scene switches | 0 dropped | 0 dropped | 0 dropped | 0 dropped |
| 6 switches at 4× CPU throttle, desktop / phone | 13 / 17 dropped | 14 / 17 | 18 / 19 | 18 / 20 |
| Same with the light hidden (the page's own cost) | | | 15 / 19 | |
| Body text (≥ 70 % opacity), worst contrast, 13 scenes × light/dark × desktop/phone | ≥ 4.5 | 4.59 | 4.57 | 4.57 |
| Faint captions (42–60 % opacity, tier colours), worst | 2.67 | 2.65 | 2.65 | 2.66 |
| WebKitGTK banding: widest flat band (cover / kept) | 53 / 96 px | 7 / 4 px | 5 / 3 px | 4 / 4 px |
| WebKitGTK: columns with no dithering | 7 % | 0 % | 0 % | 0 % |
| New console errors or warnings | | none | none | none |

- **Frames.** Every long task and dropped frame at 4× throttle happens with the light hidden too: it is the page
  re-rendering all scenes when the current scene changes (known, out of scope). No variant adds a long task.
- **Contrast.** Faint captions (the cover's "Scroll", the treemap's rank numbers, the score's tier labels) were under
  4.5:1 on main already (by design: they are drawn at 42–60 % opacity or in tier colours); the light costs them at
  most 0.5. Main's raw numbers also include text inside pictures (receipt, tiles) measured against the bare ground,
  an artefact of the check (main has no `data-picture` marks); those are left out above.
- **Test pictures** (`tests-b.png`; the top spending categories recoloured): very dark, white, grey, transparent and
  a missing colour light in warm grey or the curated palette; saturated red becomes a calm red; nine colours give
  four; skin tones give a warm amber. There are no images in the story, so a failed or slow image load does not apply:
  the light comes from local data before the first frame (a slow network changes nothing).
- **Reduced motion:** every variant still, light kept. **Light and dark, desktop and phone:** all 13 scenes captured
  in both themes on both sizes.
- **Recordings** (`a.mp4`, `b.mp4`, `c.mp4`, `before.mp4`, `b-phone-light.mp4`): the story scrolled scene to scene at
  reading pace, real timing.

Fixed during verification: the grain had lifted the light about 2× (see Shared, section 4); the lightness cap went
from 0.5 to 0.38 for 70 % labels; A's wash darkened paper into a grey band; C read pictures a frame before they had
drawn; the reduced-motion rule lost to the per-variant rules on specificity.

Not measured: frame times in the desktop app's WebKitGTK (off screen it renders no animation frames). To check in the
app: `WEBKIT_SHOW_FPS=1 npm run tauri dev`, open the year story, switch variants with the panel bottom-left, and watch
the frame counter while it idles and while scrolling.
