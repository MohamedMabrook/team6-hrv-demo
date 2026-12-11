"""Python reference for the browser parity test.
python tests/make_reference.py . OURA_DIR WHOOP_DIR REF_DIR
Writes oura_ref.csv and whoop_ref.csv (nightly table, features and forecast) using pipeline/pooled_pipeline.py."""
import sys, os, json
sys.path.insert(0, os.path.join(sys.argv[1], "pipeline"))
import pooled_pipeline as pp

M = json.load(open(os.path.join(sys.argv[1], "models/pooled_devices/browser_model.json")))
os.makedirs(sys.argv[4], exist_ok=True)

def run(N, out):
    F = pp.nightly_features(N)
    X = F[M["features"]].astype(float)
    for i, f in enumerate(M["features"]):
        X[f] = X[f].fillna(M["impute"][i])
    rel = M["intercept"] + sum(M["coef"][i] * (X[f] - M["mean"][i]) / M["scale"][i] for i, f in enumerate(M["features"]))
    F["pred_ms"] = F.baseline * (1 + rel)
    T = N.join(F, rsuffix="_f"); T.index.name = "date"; T.to_csv(out)
    print(out, len(T), "nights, with HRV:", int(N.hrv_night.notna().sum()))

if sys.argv[2] != "-":
    run(pp.nights_oura(sys.argv[2]), os.path.join(sys.argv[4], "oura_ref.csv"))
run(pp.nights_whoop(sys.argv[3]), os.path.join(sys.argv[4], "whoop_ref.csv"))
