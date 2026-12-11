# Wearable Health Detectives: HRV readiness and forecast

CS 4485 · Team 6

This project looks at heart rate variability (HRV) from consumer wearables. It has two parts:

1. **Analysis pipelines (Python).** These turn raw Apple Watch, Oura and WHOOP exports into one row per night and test whether a model can predict a person's HRV better than their own 7-night average.
2. **Live demo (one HTML page).** You drop in an Apple Watch, Oura or WHOOP export and see a morning readiness score, the night-by-night history, tonight's HRV forecast and sliders for trying "what if" changes. Everything runs inside the browser, so no data leaves the computer.

The final report is in `docs/Final_Report.docx`.

## Project structure

| Path | What it is |
|---|---|
| `demo/readiness_demo.html` | The demo page. It is a single self-contained file with the code, the model weights and the study data built in. |
| `demo/readiness_demo_original.html` | The team's earlier page. `build_page.py` uses it as the starting point. |
| `pipeline/hrv_pipeline.py` | Apple Watch pipeline. It reads `export.xml`, builds a daily table and trains models to predict HRV after waking. More detail is in `pipeline/README_apple_pipeline.md`. |
| `pipeline/pooled_pipeline.py` | Cross-device pipeline. It reads Apple, Oura and WHOOP data, builds the same nightly features for each, and tests models on people they were not trained on. It also writes `browser_model.json`. |
| `models/apple_after_waking/` | Output of the Apple pipeline: trained model, daily table, features and test results. |
| `models/pooled_devices/` | Output of the cross-device pipeline. `browser_model.json` holds the model weights the demo runs. |
| `web_source/` | Source for the demo page (see "How the page is built" below). |
| `web_source/superseded/` | Older versions of the page code, kept for reference. They are not used. |
| `tests/` | Parity test (browser code vs Python) and a browser test of the page. |
| `sample_data/export.xml` | Anonymized Apple Watch export (Dec 2025 to Dec 2026, 242 nights with HRV). |
| `sample_data/whoop_sample/` | Real WHOOP export from one person (29 days), MIT license. |
| `notebook/analysis_notebook.ipynb` | Every analysis step that was run, with outputs. |
| `media/` | Results figure and an older recording of the demo. |
| `docs/` | Final report. |

### How the page is built

`web_source/build_page.py` takes `demo/readiness_demo_original.html` and inserts these files:

- `watch_core.js`: Apple Health XML parser, nightly table, features and model prediction (same math as `pooled_pipeline.py`)
- `devices_core.js`: Oura (JSON and CSV) and WHOOP readers, zip reading in the browser, readiness scoring for uploads
- `you_top.html`, `you_forecast.html`, `you_check.html`: the drop zone, forecast card with sliders, and data check
- `you_ui.js`: connects uploads to the page, plus both slider panels
- `watch_sci.html` / `watch_sci.json`: the cross-device results shown in the Q&A tab

## Requirements

**Hardware.** None. You only need a computer. Data comes from export files, not from a live device. To use your own data, you need an Apple Watch, Oura ring or WHOOP account that can export.

**To run the demo.** A current version of Chrome or Edge on Windows, macOS or Linux. Firefox and Safari should work but were not tested. No install and no internet connection are needed.

**To rerun the analysis.** Python 3.10 or newer. We tested with these versions:

| Package | Tested version |
|---|---|
| Python | 3.13 |
| numpy | 2.5 |
| pandas | 3.0 |
| scikit-learn | 1.9 |
| joblib | 1.6 |

**To run the tests.** You also need Node.js 18 or newer (tested on 22) and, for the browser test only, Playwright.

## Installation and setup

1. Get the code:
   ```
   git clone https://github.com/MohamedMabrook/team6-hrv-demo
   cd team6-hrv-demo
   ```
2. Install the Python packages (only needed for the analysis and tests):
   ```
   pip install numpy pandas scikit-learn joblib
   ```
3. Optional: download the public Oura sample used in our results. It is not included here because its repository has no license.
   ```
   mkdir oura_sample
   curl -L -o oura_sample/sleep.json https://raw.githubusercontent.com/xiaolong-y/oura-ring-analysis/main/sleep.json
   curl -L -o oura_sample/daily_activity.json https://raw.githubusercontent.com/xiaolong-y/oura-ring-analysis/main/daily_activity.json
   ```
   On Windows PowerShell, use `Invoke-WebRequest URL -OutFile PATH` in place of `curl -L -o PATH URL`.
4. Optional, for the browser test only:
   ```
   npm install playwright
   npx playwright install chromium
   ```

## How to run

### The demo

Open `demo/readiness_demo.html` in Chrome or Edge, either by double-clicking it or by dragging it into the browser. It does not need a server.

The page has two tabs:

- **Your watch.** It opens on a study participant. Drop one or more export files on the dashed box, or click it to choose them:
  - **Apple Watch:** `export.zip` from the Health app (tap your picture, then Export All Health Data). You don't need to unzip it. You can also use `sample_data/export.xml`.
  - **Oura:** the export zip from the Oura app (a zip of CSV files), or `sleep.json` together with `daily_activity.json` from the Oura API (for example the sample from setup step 3).
  - **WHOOP:** the export zip, or `physiological_cycles.csv` from it (for example `sample_data/whoop_sample/physiological_cycles.csv`).

  Each device gets its own entry in the person menu. After a file loads, you should see:
  - the readiness gauge for the latest morning
  - "Why this score"
  - the night-by-night timeline and HRV chart
  - **Tonight's forecast**
  - a **Data check**
  - two slider panels: **What if this morning** (HRV, resting heart rate and sleep change the score) and **What if tonight** (sleep, bedtime, steps and lowest heart rate change the forecast)
- **Q&A.** How the score works, the study results and the cross-device results.

Expected results with the included and sample files:

| File | Nights | Last scored morning | Readiness | Tonight's forecast |
|---|---|---|---|---|
| `sample_data/export.xml` (Apple) | 244 | Mon, Dec 7, 2026 | 79 Ready | 88 ms |
| Oura sample (`sleep.json` + `daily_activity.json`) | 871 | Mon, Dec 15, 2025 | 86 Ready | 49 ms |
| `sample_data/whoop_sample` (WHOOP) | 27 | Wed, Jun 3, 2026 | 82 Ready | 102 ms |

A 1.2 GB Apple export takes roughly 5 to 10 seconds to read.

### The analysis

Apple Watch only. This predicts HRV after waking, using a chronological 60/20/20 split:
```
python pipeline/hrv_pipeline.py train --export sample_data/export.xml --out out_apple
```
It writes `model.joblib`, `results.json`, `test_results.csv`, `test_predictions.csv`, `daily_table.csv` and `features.csv` to `out_apple/` in about 10 seconds. Other commands are `evaluate` (score a saved model on a different export) and `predict` (forecast for the latest day).

Across devices. This predicts next-night HRV and tests on people the model never saw:
```
python pipeline/pooled_pipeline.py --apple sample_data/export.xml --oura oura_sample --whoop sample_data/whoop_sample --out out_pooled
```
It writes `pooled_results.csv`, `pooled_summary.json`, `pooled_features.csv`, `pooled_test_predictions.csv` and `browser_model.json` to `out_pooled/` in about 10 seconds. `--oura` and `--whoop` are folders. The Oura folder needs `sleep.json` and `daily_activity.json`; the WHOOP folder needs `physiological_cycles.csv`.

### Rebuilding the demo page

Run this after changing anything in `web_source/` or retraining `browser_model.json`:
```
python web_source/build_page.py demo/readiness_demo_original.html models/pooled_devices/browser_model.json web_source/watch_sci.json demo/readiness_demo.html
```

## Testing and reproducing the results

**1. Reproduce the reported numbers.** Run the two analysis commands above. The tables in `out_apple/test_results.csv` and `out_pooled/pooled_results.csv` should match `models/apple_after_waking/test_results.csv` and `models/pooled_devices/pooled_results.csv` exactly. The only difference is that the shipped pooled files use friendlier person names, such as "Oura (GitHub, 2+ yrs)" in place of `oura_1`. We checked this on a clean copy. The splits are in time order and the models use fixed random seeds, so results do not change between runs.

**2. Check that the browser gives the same answers as Python.** The page reimplements the pipeline in JavaScript, so this test compares the two night by night:
```
python tests/make_reference.py . oura_sample sample_data/whoop_sample ref_out
node tests/parity.js web_source models/pooled_devices/browser_model.json oura_sample sample_data/whoop_sample ref_out
```
Expected output: Oura `compared: 1189, missing: 0` and WHOOP `compared: 29, missing: 0`, with every `max_abs_diff` at 0 or below 1e-13 (rounding only). Without the Oura sample, pass `-` as the Oura folder to `make_reference.py`.

**3. Test the page in a browser.**
```
node tests/ui_test.js demo/readiness_demo.html sample_data/export.xml sample_data/whoop_sample/physiological_cycles.csv
```
This loads the files, moves the sliders and prints the scores. It exits with an error if the page logs any error. Expected output includes `what-if HRV 20 ms: 41`, the readiness and forecast values from the table above, and `errors: []`.

**Main results (from the files in `models/`):**
- **Across devices, tested on unseen people (220 test nights):** the 7-night average had an MAE of 8.14 ms. The best model, Ridge on HRV history, had 8.73 ms. No model beat the average.
- **Effect of sleep:** adding last night's sleep did not help. For the Oura person, Ridge with sleep was 0.12 ms worse (95% interval 0.03 to 0.22 ms worse).
- **Apple Watch only, HRV after waking:** the 7-day average had an MAE of 19.42 ms and the best model 19.34 ms, which is about the same.
- **Study cohort (23 Oura users):** Ridge on HRV and heart rate history had an MAE of 8.91 ms, against 9.31 ms for the 7-night baseline.

## Known issues and limitations

- **Oura CSV export.** Oura does not publish the column names of its app export. The page matches common names (for example `average_hrv` / "Average HRV", `lowest_heart_rate`, `bedtime_start`) and expects durations in seconds. We tested it on CSV files made from Oura API data, not on a real app export. If a real export is not recognized, the page says which files it skipped.
- **Small sample.** The cross-device results come from three people: one Apple Watch, one Oura and one WHOOP user. The WHOOP sample has only 5 test nights.
- **Apple sample data.** The included Apple file shows almost no night-to-night HRV correlation (0.08). Treat its forecasts with caution.
- **Apple vs Oura/WHOOP HRV.** Apple reports SDNN while Oura and WHOOP report RMSSD, so raw values cannot be compared across devices. Everything is compared to the person's own baseline instead.
- **"What if tonight" slider.** It can move in an unexpected direction (less sleep slightly raises the forecast). This is the model fitting noise, and the card says so.
- **New users.** Each person needs about a week of nights before scores appear ("Still learning").
- **Not medical advice.** The readiness score is a simple rule, not a validated health measure.
- **Older recording.** `media/your_watch_tab_demo.mp4` shows an older layout of the page.
- **Mismatches with the slides.** These are not fixed in the page yet:
  - The page says the study has 23 people. The slides say 21, which matches the number with Samsung HRV data.
  - The Q&A tables A and C come from older runs.
  - Some message text mentions stress or illness.
- **Third-party data.** The Oura sample (`xiaolong-y/oura-ring-analysis`) has no license, so it is linked rather than included. The WHOOP sample is from `Taylor-C-Powell/whoop-n-of-1` (MIT).
