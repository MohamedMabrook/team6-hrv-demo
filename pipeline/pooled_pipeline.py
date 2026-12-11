#!/usr/bin/env python3
"""
Pooled next-night HRV model across wearables (Apple Watch, Oura, WHOOP).

Task (same as the readiness demo's Model A): on the evening of day T-1, predict
the overnight HRV of the night ending on morning T, as % change from that person's
own 7-night average. Inputs known by that evening:
  H  history : last 3 nights' HRV vs baseline, 7-night variability
  A  activity: steps on day T-1 (log and vs usual)          [missing for WHOOP]
  S  sleep   : last night's hours, vs usual, deep/REM share, awake, efficiency,
               bedtime and its shift, lowest heart rate vs usual
HRV is each device's own overnight metric (Apple SDNN, Oura/WHOOP RMSSD); working
in % of a person's own baseline is what makes them poolable.

Usage
  python pooled_pipeline.py --apple export.xml --oura OURA_FOLDER --whoop WHOOP_FOLDER --out pooled_model
Each source is optional; add more people by repeating a flag (--oura a --oura b).
OURA_FOLDER holds sleep.json and daily_activity.json from the Oura API v2;
WHOOP_FOLDER holds physiological_cycles.csv from a WHOOP data export.
"""
import argparse, json, sys
from pathlib import Path
import numpy as np, pandas as pd
from sklearn.pipeline import make_pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import Ridge
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor

GROUPS = {"history": ["lag1_rel", "lag2_rel", "lag3_rel", "cv7"],
          "activity": ["log_steps", "steps_rel"],
          "sleep": ["asleep_h", "sleep_rel", "deep_frac", "rem_frac", "awake_h", "efficiency",
                    "onset_h", "onset_shift", "hr_low_rel"]}
SETS = {"H": ["history"], "H+A": ["history", "activity"], "H+A+S": ["history", "activity", "sleep"]}
def cols(s): return [c for g in SETS[s] for c in GROUPS[g]]
NIGHT_COLS = ["hrv_night", "hr_low", "asleep_h", "deep_frac", "rem_frac", "awake_h", "efficiency", "onset_h", "steps"]

# ------------------------------------------------------------------ converters -> one row per wake-up date
def _onset_h(on): return ((on - (on.dt.normalize() + pd.Timedelta(hours=18))).dt.total_seconds() / 3600) % 24
def _local(s): return pd.to_datetime(s.astype(str).str[:19])

def nights_apple(path):
    sys.path.insert(0, str(Path(__file__).parent)); import hrv_pipeline as hp
    D, _ = hp.build_daily(hp.parse_export(path))
    N = D.rename(columns={"hr_sleep_min": "hr_low"})
    return N[NIGHT_COLS]

def nights_oura(folder):
    js = lambda f: (lambda d: d["data"] if isinstance(d, dict) else d)(json.load(open(Path(folder) / f)))
    s = pd.DataFrame(js("sleep.json")); s = s[s["type"] == "long_sleep"].copy()
    s["wake"], s["onset"] = _local(s.bedtime_end), _local(s.bedtime_start)
    s["date"] = s.wake.dt.normalize()
    s = s.sort_values("total_sleep_duration").groupby("date").tail(1).set_index("date").sort_index()
    t = s.total_sleep_duration
    N = pd.DataFrame({"hrv_night": s.average_hrv.astype(float), "hr_low": s.lowest_heart_rate.astype(float),
                      "asleep_h": t / 3600, "deep_frac": s.deep_sleep_duration / t, "rem_frac": s.rem_sleep_duration / t,
                      "awake_h": s.awake_time / 3600, "efficiency": s.efficiency / 100, "onset_h": _onset_h(s.onset)})
    a = pd.DataFrame(js("daily_activity.json")); st = a.groupby(pd.to_datetime(a.day)).steps.max()
    idx = pd.date_range(min(N.index.min(), st.index.min()), max(N.index.max(), st.index.max()))
    N = N.reindex(idx); N["steps"] = st.reindex(idx)
    return N[NIGHT_COLS]

def nights_whoop(folder):
    c = pd.read_csv(Path(folder) / "physiological_cycles.csv").dropna(subset=["Wake onset", "Heart rate variability (ms)"])
    c["wake"], c["onset"] = pd.to_datetime(c["Wake onset"]), pd.to_datetime(c["Sleep onset"])
    c["date"] = c.wake.dt.normalize()
    c = c.sort_values("Asleep duration (min)").groupby("date").tail(1).set_index("date").sort_index()
    a = c["Asleep duration (min)"]
    N = pd.DataFrame({"hrv_night": c["Heart rate variability (ms)"].astype(float), "hr_low": c["Resting heart rate (bpm)"].astype(float),
                      "asleep_h": a / 60, "deep_frac": c["Deep (SWS) duration (min)"] / a, "rem_frac": c["REM duration (min)"] / a,
                      "awake_h": c["Awake duration (min)"] / 60, "efficiency": c["Sleep efficiency %"] / 100,
                      "onset_h": _onset_h(c.onset), "steps": np.nan})
    return N.reindex(pd.date_range(N.index.min(), N.index.max()))[NIGHT_COLS]

# ------------------------------------------------------------------ features
def nightly_features(N, k=7, m=3):
    r = lambda s, lag=1: s.shift(lag).rolling(k, min_periods=m)
    y = N.hrv_night; F = pd.DataFrame(index=N.index)
    F["baseline"] = b = r(y).mean(); F["cv7"] = r(y).std() / b
    for L in (1, 2, 3): F[f"lag{L}_rel"] = y.shift(L) / b - 1
    st = N.steps.shift(1)
    F["log_steps"] = np.log1p(st); F["steps_rel"] = st / r(N.steps, 2).mean() - 1
    for c in ["asleep_h", "deep_frac", "rem_frac", "awake_h", "efficiency", "onset_h"]: F[c] = N[c].shift(1)
    F["sleep_rel"] = N.asleep_h.shift(1) - r(N.asleep_h, 2).mean()
    F["onset_shift"] = N.onset_h.shift(1) - r(N.onset_h, 2).mean()
    F["hr_low_rel"] = N.hr_low.shift(1) - r(N.hr_low, 2).mean()
    F["y"] = y; F["y_rel"] = y / b - 1
    return F

# ------------------------------------------------------------------ models and metrics
def models(seed=0):
    return {"Ridge": lambda: make_pipeline(SimpleImputer(strategy="median", add_indicator=False), StandardScaler(), Ridge(alpha=30)),
            "Gradient boosting": lambda: HistGradientBoostingRegressor(max_depth=2, learning_rate=0.05, max_iter=200, min_samples_leaf=20, l2_regularization=1.0, random_state=seed),
            "Random forest": lambda: make_pipeline(SimpleImputer(strategy="median"), RandomForestRegressor(n_estimators=300, min_samples_leaf=10, max_features=0.5, random_state=seed, n_jobs=-1))}
def metrics(y, p):
    e = p - y
    return dict(MAE=float(np.mean(np.abs(e))), RMSE=float(np.sqrt(np.mean(e ** 2))), R2=float(1 - np.sum(e ** 2) / np.sum((y - y.mean()) ** 2)))
def to_ms(E, rel): return E.baseline.values * (1 + rel)
def block_boot(d, B=2000, block=7, seed=0):
    rng = np.random.default_rng(seed); n = len(d); st = np.arange(max(n - block + 1, 1)); nb = int(np.ceil(n / block)); out = np.empty(B)
    for i in range(B):
        idx = (rng.choice(st, nb)[:, None] + np.arange(block)).ravel()[:n]; out[i] = d[idx].mean()
    return float(d.mean()), [float(x) for x in np.percentile(out, [2.5, 97.5])]

def run(people, out):
    out = Path(out); out.mkdir(parents=True, exist_ok=True)
    rows = []
    for pid, (dev, met, N) in people.items():
        F = nightly_features(N); E = F[F.y.notna() & F.baseline.notna()].copy()
        n = len(E); a, b = int(.6 * n), int(.8 * n)
        E["person"], E["device"], E["metric"] = pid, dev, met
        E["part"] = ["train"] * a + ["val"] * (b - a) + ["test"] * (n - b)
        rows.append(E)
    A = pd.concat(rows); A.to_csv(out / "pooled_features.csv")
    people_info = {p: dict(device=g.device.iloc[0], hrv_metric=g.metric.iloc[0], nights=int(len(g)),
                           first=str(g.index.min().date()), last=str(g.index.max().date()),
                           test_nights=int((g.part == "test").sum()),
                           night_to_night_r=float(people[p][2].hrv_night.autocorr(1)),
                           hrv_vs_lowHR_r=float(people[p][2].hrv_night.corr(people[p][2].hr_low)))
                   for p, g in A.groupby("person", sort=False)}
    TR, TE = A[A.part != "test"], A[A.part == "test"]
    res, preds = [], TE[["person", "y", "baseline"]].copy()
    def add(scheme, name, kind, fs, p):
        preds[f"{scheme}|{name}|{fs}"] = p
        for who, idx in [("all", slice(None))] + [(q, (TE.person == q).values) for q in TE.person.unique()]:
            yy, pp = TE.y.values[idx], p[idx]
            if len(yy) > 2: res.append(dict(scheme=scheme, model=name, kind=kind, features=fs, test_person=who, n=int(len(yy)), **metrics(yy, pp)))
    for sch in ("within", "unseen-person"):
        add(sch, "Same as last night", "baseline", "-", to_ms(TE, TE.lag1_rel.fillna(0).values))
        add(sch, "7-night average", "baseline", "-", to_ms(TE, np.zeros(len(TE))))
    # within: pooled train on every person's earlier nights; unseen-person: train only on the OTHER people
    for fs in SETS:
        for mname, mk in models().items():
            m = mk().fit(TR[cols(fs)], TR.y_rel); add("within", mname, "model", fs, to_ms(TE, m.predict(TE[cols(fs)])))
            p = np.empty(len(TE))
            for q in TE.person.unique():
                tr = A[A.person != q]; msk = (TE.person == q).values
                p[msk] = to_ms(TE[msk], mk().fit(tr[cols(fs)], tr.y_rel).predict(TE[msk][cols(fs)]))
            add("unseen-person", mname, "model", fs, p)
    R = pd.DataFrame(res); R.to_csv(out / "pooled_results.csv", index=False); preds.to_csv(out / "pooled_test_predictions.csv")
    # does sleep help? (same model, H+A vs H+A+S) per person, within scheme
    sleep = []
    for mname in models():
        for q in TE.person.unique():
            msk = (TE.person == q).values
            if msk.sum() < 10: continue
            e0 = np.abs(preds[f"within|{mname}|H+A"].values[msk] - TE.y.values[msk]); e1 = np.abs(preds[f"within|{mname}|H+A+S"].values[msk] - TE.y.values[msk])
            d, ci = block_boot(e0 - e1); sleep.append(dict(model=mname, person=q, n=int(msk.sum()), MAE_reduction_ms=d, ci95=ci))
    # final browser model: Ridge on H+A+S fitted on every night of every person
    fs = "H+A+S"; m = models()["Ridge"]().fit(A[cols(fs)], A.y_rel)
    imp, sc, rg = m.named_steps["simpleimputer"], m.named_steps["standardscaler"], m.named_steps["ridge"]
    browser = dict(task="next-night HRV, % change from own 7-night average", features=cols(fs),
                   impute=[float(x) for x in imp.statistics_], mean=[float(x) for x in sc.mean_], scale=[float(x) for x in sc.scale_],
                   coef=[float(x) for x in rg.coef_], intercept=float(rg.intercept_), trained_on=people_info,
                   coef_per_sd={c: float(w) for c, w in zip(cols(fs), rg.coef_)})
    json.dump(browser, open(out / "browser_model.json", "w"), indent=1)
    summary = dict(people=people_info, sleep_tests=sleep)
    json.dump(summary, open(out / "pooled_summary.json", "w"), indent=1, default=str)
    return A, R, preds, summary, browser

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apple", action="append", default=[]); ap.add_argument("--oura", action="append", default=[])
    ap.add_argument("--whoop", action="append", default=[]); ap.add_argument("--out", default="pooled_model")
    a = ap.parse_args(); P = {}
    for i, f in enumerate(a.apple): P[f"apple_{i+1}"] = ("Apple Watch", "SDNN", nights_apple(f))
    for i, f in enumerate(a.oura): P[f"oura_{i+1}"] = ("Oura ring", "RMSSD", nights_oura(f))
    for i, f in enumerate(a.whoop): P[f"whoop_{i+1}"] = ("WHOOP", "RMSSD", nights_whoop(f))
    *_, R, _, S, _ = run(P, a.out)
    print(R[R.test_person == "all"].sort_values(["scheme", "MAE"]).to_string(index=False)); print(json.dumps(S, indent=1, default=str))
