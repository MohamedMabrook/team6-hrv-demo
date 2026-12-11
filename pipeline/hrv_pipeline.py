#!/usr/bin/env python3
"""
Next-day HRV pipeline for Apple Health exports (export.xml).

Question it answers: given what the watch knows when you wake up on day T
(your recent HRV, yesterday's activity, and last night's sleep), how well can
we predict your HRV for the rest of day T?  And does adding sleep help?

Usage
  python hrv_pipeline.py train    --export export.xml       --out hrv_model
  python hrv_pipeline.py evaluate --export other_export.xml --model hrv_model
  python hrv_pipeline.py predict  --export other_export.xml --model hrv_model

Design choices (all editable in CONFIG):
  * Target  = mean Apple HRV (SDNN, ms) of readings on day T taken AFTER the main
              sleep ends. Overnight readings are kept out of the target so they
              can be used as an input without leaking.
  * Everything is relative to a person's own 7-day baseline (b = mean of the
    previous 7 days' target). The model predicts % change from b, so a model
    trained on one watch can be applied to another person with a different
    HRV scale. The first ~7 days of any new export are "calibration".
  * Splits are chronological (train 60% / validation 20% / test 20%):
    no shuffling, so the model never sees the future.
"""
import argparse, json, sys, xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np, pandas as pd
import joblib
from sklearn.pipeline import make_pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import Ridge
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor

CONFIG = dict(baseline_days=7, min_baseline=3, sleep_gap_h=2.0, min_main_sleep_h=2.0,
              split=(0.6, 0.2, 0.2), seed=0, boot=2000, block=7)

KINDS = {"HKQuantityTypeIdentifierHeartRate": "hr",
         "HKQuantityTypeIdentifierHeartRateVariabilitySDNN": "sdnn",
         "HKQuantityTypeIdentifierStepCount": "steps",
         "HKCategoryTypeIdentifierSleepAnalysis": "sleep"}

FEATURE_GROUPS = {
    "history":  ["lag1_rel", "lag2_rel", "lag3_rel", "cv7"],
    "activity": ["log_steps_prev", "steps_rel", "hr_day_rel"],
    "sleep":    ["asleep_h", "sleep_rel", "deep_frac", "rem_frac", "awake_h", "efficiency",
                 "onset_h", "onset_shift", "hr_sleep_min_rel", "hr_sleep_mean_rel"],
    "night_hrv": ["hrv_night_rel"],
}
FEATURE_SETS = {
    "H: HRV history":                    ["history"],
    "H+A: + activity":                   ["history", "activity"],
    "H+A+S: + sleep":                    ["history", "activity", "sleep"],
    "H+A+S+N: + overnight HRV":          ["history", "activity", "sleep", "night_hrv"],
}
def cols_for(fs): return [c for g in FEATURE_SETS[fs] for c in FEATURE_GROUPS[g]]

# ---------------------------------------------------------------- 1. parse
def parse_export(path):
    rows = []
    for _, el in ET.iterparse(path, events=("end",)):
        if el.tag == "Record":
            k = KINDS.get(el.get("type"))
            if k:
                rows.append((k, el.get("startDate")[:19], el.get("endDate")[:19],
                             el.get("value"), el.get("sourceName")))
        el.clear()
    df = pd.DataFrame(rows, columns=["kind", "start", "end", "value", "source"])
    df["start"] = pd.to_datetime(df.start); df["end"] = pd.to_datetime(df.end)   # local wall-clock time
    return df

def pick_watch(df):
    """The watch is the source that writes HRV (phones don't)."""
    s = df[df.kind == "sdnn"].source
    return (s if len(s) else df[df.kind == "hr"].source).value_counts().index[0]

# ---------------------------------------------------------------- 2. nights
def build_nights(sl, gap_h, min_h):
    sl = sl[~sl.value.str.endswith("InBed")].sort_values("start").copy()
    sl["asleep"] = sl.value.str.contains("Asleep")
    sl["dur"] = (sl.end - sl.start).dt.total_seconds() / 3600
    prev_end = sl.end.cummax().shift()
    sl["cluster"] = (sl.start > prev_end + pd.Timedelta(hours=gap_h)).cumsum()
    out = []
    for _, g in sl.groupby("cluster"):
        a = g[g.asleep]
        if a.empty: continue
        st = lambda s: g.loc[g.value.str.endswith(s), "dur"].sum()
        onset, wake = a.start.min(), a.end.max()
        asleep = a.dur.sum()
        out.append(dict(onset=onset, wake=wake, asleep_h=asleep, deep_h=st("AsleepDeep"),
                        rem_h=st("AsleepREM"), awake_h=st("Awake"),
                        efficiency=asleep / max((wake - onset).total_seconds() / 3600, 1e-6)))
    n = pd.DataFrame(out)
    n = n[n.asleep_h >= min_h]
    n["day"] = n.wake.dt.normalize()
    n = n.sort_values("asleep_h").groupby("day").tail(1).set_index("day").sort_index()  # main sleep per wake day
    n["deep_frac"] = n.deep_h / n.asleep_h; n["rem_frac"] = n.rem_h / n.asleep_h
    on = n.onset
    n["onset_h"] = (on - (on.dt.normalize() + pd.Timedelta(hours=18))).dt.total_seconds() / 3600 % 24  # hours after 6 pm
    return n

def window_stat(t, v, a, b, fn):
    i, j = np.searchsorted(t, a), np.searchsorted(t, b)
    return fn(v[i:j]) if j > i else np.nan

# ---------------------------------------------------------------- 3. daily table
def build_daily(df, cfg=CONFIG):
    w = pick_watch(df)
    d = df[df.source == w]
    hr = d[d.kind == "hr"].sort_values("start"); hr_t, hr_v = hr.start.values, hr.value.astype(float).values
    sd = d[d.kind == "sdnn"].sort_values("start"); sd_t, sd_v = sd.start.values, sd.value.astype(float).values
    nights = build_nights(d[d.kind == "sleep"], cfg["sleep_gap_h"], cfg["min_main_sleep_h"])
    days = pd.date_range(d.start.min().normalize(), d.start.max().normalize(), freq="D")
    D = pd.DataFrame(index=days).join(nights[["onset", "wake", "asleep_h", "deep_frac", "rem_frac",
                                              "awake_h", "efficiency", "onset_h"]])
    st = d[d.kind == "steps"]
    D["steps"] = st.groupby(st.start.dt.normalize()).value.apply(lambda s: s.astype(float).sum()).reindex(days)
    p5 = lambda x: np.percentile(x, 5)
    rec = []
    for day, r in D.iterrows():
        morning = r.wake if pd.notna(r.wake) else day + pd.Timedelta(hours=8)
        end = day + pd.Timedelta(days=1)
        rec.append(dict(
            hrv_wake=window_stat(sd_t, sd_v, np.datetime64(morning), np.datetime64(end), np.mean),
            n_hrv_wake=window_stat(sd_t, sd_v, np.datetime64(morning), np.datetime64(end), len),
            hrv_night=window_stat(sd_t, sd_v, np.datetime64(r.onset), np.datetime64(r.wake), np.mean) if pd.notna(r.onset) else np.nan,
            hr_sleep_min=window_stat(hr_t, hr_v, np.datetime64(r.onset), np.datetime64(r.wake), p5) if pd.notna(r.onset) else np.nan,
            hr_sleep_mean=window_stat(hr_t, hr_v, np.datetime64(r.onset), np.datetime64(r.wake), np.mean) if pd.notna(r.onset) else np.nan,
            hr_day=window_stat(hr_t, hr_v, np.datetime64(day + pd.Timedelta(hours=9)), np.datetime64(day + pd.Timedelta(hours=21)), np.mean)))
    D = D.join(pd.DataFrame(rec, index=days))
    D.index.name = "date"
    return D, w

# ---------------------------------------------------------------- 4. features
def make_features(D, cfg=CONFIG):
    k, m = cfg["baseline_days"], cfg["min_baseline"]
    roll = lambda s, lag=1: s.shift(lag).rolling(k, min_periods=m)
    y = D.hrv_wake
    F = pd.DataFrame(index=D.index)
    F["baseline"] = b = roll(y).mean()
    F["cv7"] = roll(y).std() / b
    for L in (1, 2, 3): F[f"lag{L}_rel"] = y.shift(L) / b - 1
    F["log_steps_prev"] = np.log1p(D.steps.shift(1))
    F["steps_rel"] = D.steps.shift(1) / roll(D.steps, 2).mean() - 1
    F["hr_day_rel"] = D.hr_day.shift(1) - roll(D.hr_day, 2).mean()
    for c in ["asleep_h", "deep_frac", "rem_frac", "awake_h", "efficiency", "onset_h"]: F[c] = D[c]
    F["sleep_rel"] = D.asleep_h - roll(D.asleep_h).mean()
    F["onset_shift"] = D.onset_h - roll(D.onset_h).mean()
    F["hr_sleep_min_rel"] = D.hr_sleep_min - roll(D.hr_sleep_min).mean()
    F["hr_sleep_mean_rel"] = D.hr_sleep_mean - roll(D.hr_sleep_mean).mean()
    F["hrv_night_rel"] = D.hrv_night / b - 1
    F["y"] = y
    F["y_rel"] = y / b - 1
    return F

def eligible(F):  # rows with a target and a personal baseline (not calibrating)
    return F[F.y.notna() & F.baseline.notna()]

# ---------------------------------------------------------------- 5. models
def model_grid(seed):
    g = []
    for a in (0.3, 3, 30, 300):
        g.append(("Ridge", dict(alpha=a), lambda a=a: make_pipeline(SimpleImputer(strategy="median", add_indicator=True), StandardScaler(), Ridge(alpha=a))))
    for dpt in (2, 3):
        g.append(("Gradient boosting", dict(max_depth=dpt), lambda dpt=dpt: HistGradientBoostingRegressor(max_depth=dpt, learning_rate=0.05, max_iter=150, min_samples_leaf=15, l2_regularization=1.0, random_state=seed)))
    for leaf in (5, 15):
        g.append(("Random forest", dict(min_samples_leaf=leaf), lambda leaf=leaf: make_pipeline(SimpleImputer(strategy="median", add_indicator=True), RandomForestRegressor(n_estimators=300, min_samples_leaf=leaf, max_features=0.5, random_state=seed, n_jobs=-1))))
    return g

def metrics(y, p):
    e = p - y
    return dict(MAE=float(np.mean(np.abs(e))), RMSE=float(np.sqrt(np.mean(e**2))),
                R2=float(1 - np.sum(e**2) / np.sum((y - y.mean())**2)))

def to_ms(F, pred_rel): return F.baseline.values * (1 + pred_rel)

def chrono_split(E, frac):
    n = len(E); a = int(n * frac[0]); b = int(n * (frac[0] + frac[1]))
    return E.iloc[:a], E.iloc[a:b], E.iloc[b:]

def block_boot_diff(err_a, err_b, B, block, seed):
    """Moving-block bootstrap of mean(|err_a|) - mean(|err_b|); keeps day-to-day autocorrelation."""
    rng = np.random.default_rng(seed); n = len(err_a); d = np.abs(err_a) - np.abs(err_b)
    starts = np.arange(n - block + 1); nb = int(np.ceil(n / block)); out = np.empty(B)
    for i in range(B):
        idx = (rng.choice(starts, nb)[:, None] + np.arange(block)).ravel()[:n]
        out[i] = d[idx].mean()
    return float(d.mean()), np.percentile(out, [2.5, 97.5]).tolist()

# ---------------------------------------------------------------- 6. train
def train(export, out, cfg=CONFIG):
    out = Path(out); out.mkdir(parents=True, exist_ok=True)
    D, watch = build_daily(parse_export(export), cfg)
    F = make_features(D, cfg); E = eligible(F)
    tr, va, te = chrono_split(E, cfg["split"]); trva = pd.concat([tr, va])
    rows, preds, chosen = [], pd.DataFrame(index=te.index, data={"y": te.y, "baseline": te.baseline}), {}
    for name, rel in [("Same as yesterday", te.lag1_rel.fillna(0).values), ("7-day average", np.zeros(len(te)))]:
        p = to_ms(te, rel); preds[name] = p
        rows.append(dict(model=name, features="-", kind="baseline", **metrics(te.y.values, p)))
    for fs in FEATURE_SETS:
        cols = cols_for(fs)
        for mname in ("Ridge", "Gradient boosting", "Random forest"):
            best = None
            for nm, params, mk in model_grid(cfg["seed"]):
                if nm != mname: continue
                m = mk().fit(tr[cols], tr.y_rel)
                mae = metrics(va.y.values, to_ms(va, m.predict(va[cols])))["MAE"]
                if best is None or mae < best[0]: best = (mae, params, mk)
            m = best[2]().fit(trva[cols], trva.y_rel)
            p = to_ms(te, m.predict(te[cols])); key = f"{mname} | {fs}"; preds[key] = p
            chosen[key] = dict(val_MAE=best[0], params=best[1])
            rows.append(dict(model=mname, features=fs, kind="model", val_MAE=best[0], **metrics(te.y.values, p)))
    res = pd.DataFrame(rows)
    # Does sleep help?  Same model family, H+A vs H+A+S, on the test days.
    sleep_tests = []
    for mname in ("Ridge", "Gradient boosting", "Random forest"):
        for a, b in [("H+A: + activity", "H+A+S: + sleep"), ("H+A+S: + sleep", "H+A+S+N: + overnight HRV")]:
            ea = preds[f"{mname} | {a}"] - te.y.values; eb = preds[f"{mname} | {b}"] - te.y.values
            diff, ci = block_boot_diff(ea.values, eb.values, cfg["boot"], cfg["block"], cfg["seed"])
            sleep_tests.append(dict(model=mname, without=a, with_=b, MAE_reduction_ms=diff, ci95=ci))
    # Final model: best validation MAE overall, refit on every eligible day.
    best_key = min(chosen, key=lambda k: chosen[k]["val_MAE"]); mname, fs = best_key.split(" | ")
    mk = [mk for nm, pr, mk in model_grid(cfg["seed"]) if nm == mname and pr == chosen[best_key]["params"]][0]
    final = mk().fit(E[cols_for(fs)], E.y_rel)
    joblib.dump(dict(model=final, features=cols_for(fs), feature_set=fs, model_name=mname,
                     params=chosen[best_key]["params"], config=cfg), out / "model.joblib")
    D.to_csv(out / "daily_table.csv"); F.to_csv(out / "features.csv"); preds.to_csv(out / "test_predictions.csv")
    res.to_csv(out / "test_results.csv", index=False)
    info = dict(watch_source=watch, days=len(D), eligible_days=len(E),
                split_days=dict(train=len(tr), validation=len(va), test=len(te)),
                split_dates=dict(train=[str(tr.index[0].date()), str(tr.index[-1].date())],
                                 validation=[str(va.index[0].date()), str(va.index[-1].date())],
                                 test=[str(te.index[0].date()), str(te.index[-1].date())]),
                final_model=dict(name=mname, feature_set=fs, params=chosen[best_key]["params"]),
                sleep_tests=sleep_tests)
    # Same shape the Team 6 readiness demo's Science tab reads (results: model, kind, MAE, RMSE, R2).
    demo = {"modelApple": dict(n=len(te), people=1, target="Apple Watch SDNN after waking (ms)",
            results=[dict(model=r.model if r.kind == "baseline" else f"{r.model} ({r.features.split(':')[0]})",
                          kind=r.kind, MAE=r.MAE, RMSE=r.RMSE, R2=r.R2) for r in res.itertuples()])}
    json.dump(dict(info=info, demo=demo), open(out / "results.json", "w"), indent=2)
    return D, F, E, res, preds, info

# ---------------------------------------------------------------- 7. apply to a new watch
def apply(export, model_dir):
    bundle = joblib.load(Path(model_dir) / "model.joblib")
    D, _ = build_daily(parse_export(export), bundle["config"]); F = make_features(D, bundle["config"])
    ok = F.baseline.notna()
    F["pred_ms"] = np.where(ok, F.baseline * (1 + bundle["model"].predict(F[bundle["features"]])), np.nan)
    F["status"] = np.where(ok, "predicted", "calibrating (needs 3+ of the last 7 days)")
    return F, bundle

def evaluate(export, model_dir):
    F, bundle = apply(export, model_dir); E = F[F.y.notna() & F.pred_ms.notna()]
    out = {"model": metrics(E.y.values, E.pred_ms.values),
           "baseline_7day": metrics(E.y.values, E.baseline.values),
           "baseline_yesterday": metrics(E.y.values, (E.baseline * (1 + E.lag1_rel.fillna(0))).values),
           "days": int(len(E))}
    return out, F

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); sp = ap.add_subparsers(dest="cmd", required=True)
    t = sp.add_parser("train"); t.add_argument("--export", required=True); t.add_argument("--out", default="hrv_model")
    for c in ("evaluate", "predict"):
        p = sp.add_parser(c); p.add_argument("--export", required=True); p.add_argument("--model", default="hrv_model")
    a = ap.parse_args()
    if a.cmd == "train":
        *_, res, _, info = train(a.export, a.out)
        print(res.sort_values("MAE").to_string(index=False)); print(json.dumps(info, indent=2))
    elif a.cmd == "evaluate":
        out, _ = evaluate(a.export, a.model); print(json.dumps(out, indent=2))
    else:
        F, b = apply(a.export, a.model); last = F.dropna(subset=["pred_ms"]).iloc[-1]
        print(f"{last.name.date()}: predicted HRV after waking {last.pred_ms:.0f} ms "
              f"(your 7-day baseline {last.baseline:.0f} ms, model: {b['model_name']}, {b['feature_set']})")
