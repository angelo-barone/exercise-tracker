#!/usr/bin/env python3
"""Turn the Logbook Worker's /data reply (on stdin) into the small JSON the Hub's
gym panel reads (on stdout). Holds no keys and no data; it only reshapes.
Per session: date, day, gym, volume (reps x weight over every logged set,
null sets and sets missing reps or weight skipped). Plus the 10 heaviest lifts.
The Hub page works out days since, weeks, streaks and charts itself from these."""
import json, sys

NAMES = {"p_chestpress": "Chest press", "p_shoulder": "Shoulder press", "p_incline": "Incline bench press",
         "pl_pulldown": "Lat pulldown", "pl_row": "Seated row", "pl_curl": "Bicep curl", "pl_hammer": "Hammer curl",
         "pl_reardelt": "Rear delt", "lg_press": "Leg press", "lg_calf": "Calf raise", "lg_legcurl": "Leg curl",
         "lg_legext": "Leg extension"}

def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None

def main():
    raw = json.load(sys.stdin)
    if not raw.get("ok", True) or "data" not in raw:
        print(json.dumps({"error": raw.get("error") or "no data"}))
        return
    d = raw["data"] or {}
    custom = d.get("custom") or {}
    ses, best = [], {}
    for key in sorted((d.get("sessions") or {}).keys()):
        s = d["sessions"][key] or {}
        date = s.get("date") or key[:10]
        vol, nsets = 0.0, 0
        for ex, sets in (s.get("log") or {}).items():
            for st in sets or []:
                if not isinstance(st, dict):
                    continue
                r, w = num(st.get("reps")), num(st.get("weight"))
                if r is None or w is None:
                    continue
                nsets += 1
                vol += r * w
                nm = NAMES.get(ex) or (custom.get(ex) or {}).get("name") or (s.get("names") or {}).get(ex) or ex
                nm = " ".join(str(nm).replace("-", " ").replace(":", " ").split())
                if w > best.get(nm, -1):
                    best[nm] = w
        if nsets:
            ses.append([date, s.get("day") or "", s.get("gym") or "", int(round(vol)), nsets])
    prs = sorted(best.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    out = {"v": 1, "receivedAt": raw.get("receivedAt"), "appVersion": raw.get("appVersion"),
           "ses": ses, "prs": [[n, int(w) if float(w).is_integer() else w] for n, w in prs]}
    print(json.dumps(out, separators=(",", ":")))

if __name__ == "__main__":
    main()
