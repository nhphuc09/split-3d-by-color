# Split 3D by color

Split a 3D model into color regions, paint it, and export multi‑plate print
files — all in the browser, no install and no server. Minimal black & white UI,
available in **English and Vietnamese**.

![Overview](docs/01-overview.jpg)

## Features

- **Open files:** 3MF (Bambu Studio / OrcaSlicer), STL, OBJ.
- **Split by color:** click a color region to split it into an inlay piece plus a
  pocketed body — choose a flat patch or a projected plug, with a clearance gap
  and round peg joints.
- **Paint:** smart fill, brush, region fill, and height band.
- **Export:** a full multi‑plate Bambu 3MF, or a ZIP of plates (STL / 3MF).
- **Bilingual:** switch English ⇄ Vietnamese with the EN/VI button.
- **Runs in the browser:** nothing to install, works offline.

## How to use

1. **Open the app** — open `Tach-3D-theo-mau.standalone.html` in a browser
   (Chrome, Edge, …). Everything is bundled into that one file.
2. **Load a model** — click **Open 3D file** and pick a `.3mf / .stl / .obj`,
   or click **Use sample model** to try it out.
3. **Split** — on the **Split** tab, click a color region on the model, adjust
   the parameters if needed, then press **Split**.

   ![Select a region](docs/02-split-select.jpg)

4. **Paint** — on the **Paint** tab, pick a color and a tool, then paint directly
   on the model.
5. **Export** — on the **Export** tab, choose the print bed size, then press
   **Export Bambu 3MF** or **Download plates ZIP**.

   ![Export plates](docs/03-export-plates.jpg)

6. **Change language** — click the **EN / VI** button in the top‑right corner.

## Run from source

Serve the folder with a static server (don't open `index.html` via `file://`):

```bash
python -m http.server 8000
```

then open http://localhost:8000
