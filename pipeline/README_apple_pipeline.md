# Next-day HRV pipeline (Apple Watch)

`hrv_pipeline.py` turns an Apple Health `export.xml` into one row per day, trains models to predict
**HRV after waking (Apple's SDNN, ms)** from what is known at wake-up, and compares them with simple baselines.

## Run it
```
pip install numpy pandas scikit-learn joblib
python hrv_pipeline.py train    --export export.xml       --out hrv_model   # train + chronological test
python hrv_pipeline.py evaluate --export friend_export.xml --model hrv_model # score on a different watch/person
python hrv_pipeline.py predict  --export friend_export.xml --model hrv_model # forecast for the latest day
```

## What it does
1. **Parse**: streams the XML and keeps heart rate, HRV (SDNN), steps and sleep stages. It uses the source that records HRV (the watch), which avoids double-counting phone steps.
2. **Nights**: groups sleep-stage records into sessions (a gap over 2 h starts a new one) and keeps the longest session per wake-up day. It computes hours asleep, deep and REM share, time awake, efficiency, bedtime, and overnight heart rate (5th percentile and mean) and HRV.
3. **Target**: the mean SDNN of the readings on day T taken *after* the main sleep ends. Overnight readings stay out of the target, so they can be inputs without leaking.
4. **Features**: everything is relative to the person's own previous 7 days, and the model predicts the % change from that baseline. This is what lets a model trained on one watch be applied to another person. The first ~7 days of a new export are "calibrating", like the demo's "Still learning this person".
   - H, HRV history: the last 3 days vs baseline, and 7-day variability
   - A, activity: yesterday's steps (absolute and vs usual), daytime heart rate vs usual
   - S, sleep: hours, vs usual, deep/REM share, awake, efficiency, bedtime and its shift, overnight HR vs usual
   - N, overnight HRV vs baseline
5. **Split**: in time order, 60% train / 20% validation (picks hyperparameters) / 20% test. No shuffling.
6. **Models**: Ridge, gradient boosting and random forest on each cumulative feature set (H, H+A, H+A+S, H+A+S+N). Baselines are "same as yesterday" and "7-day average".
7. **Does sleep help?**: a paired moving-block bootstrap (7-day blocks) of the test MAE difference between H+A and H+A+S.

## Outputs (in `hrv_model/`)
`model.joblib` (best model by validation MAE, refit on all days), `results.json` (its `demo.modelApple`
block has the same shape as the readiness demo's Science tables: model, kind, MAE, RMSE, R2), `test_results.csv`,
`test_predictions.csv`, `daily_table.csv`, `features.csv`.

## Ways to use a second Apple Watch export
- **Train on A, test on B** (`evaluate`): the honest test of whether it works for a new person.
- **Pool several exports**: concatenate their feature tables, then split by *person* (leave-one-person-out), not by day.
- `evaluate` on the *same* export you trained on is in-sample (the final model has seen those days), so don't report it as accuracy.
