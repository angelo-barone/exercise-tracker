# The program file

`program.json` holds the whole exercise program. The app checks it each time it opens online. When `version` changes, a banner shows what would be added, changed or removed, and nothing happens until you tap Apply. Logged history is never touched.

## Format

```json
{
 "format": 1,
 "version": 7,
 "updated": "2026-11-02",
 "note": "One line on what changed.",
 "removed": ["id_of_an_exercise_to_delete"],
 "fullBody": ["lg_press", "p_incline", "pl_pulldown"],
 "upper": ["p_incline", "pl_pulldown"],
 "lower": ["lg_press"],
 "groups": [{ "id": "g_row", "name": "Closed Grip Row", "members": ["c_a", "c_b"] }],
 "exercises": [
  { "id": "p_incline", "name": "Incline Bench Press", "day": "push", "sets": 3, "lo": 6, "hi": 10,
    "load": "upper", "gym": "both", "rest": 120, "warmup": 2, "muscle": "Chest", "gear": "...", "cue": "..." }
 ]
}
```

| Field | Meaning |
|---|---|
| `day` | `push`, `pull`, `legs` or `any` |
| `sets`, `lo`, `hi` | Number of sets (1 to 10) and the rep range |
| `load` | `upper` or `lower`, which sets the size of the weight jumps the app suggests |
| `gym` | `both` (default) or one gym. A tag hides the exercise at the other gym |
| `rest`, `warmup` | Rest in seconds and number of warm up sets, both optional |
| `muscle` | Heading the exercise sits under, optional, up to 30 letters |
| `gear`, `cue` | Optional text |

The order of exercises in the file, within each day, is the order in the app.

## Rules

- Never change an existing `id`. It carries the exercise's history. Rename an exercise by changing `name`.
- To remove an exercise, delete it from `exercises` and add its id to `removed`. An id in both lists is refused.
- An exercise left out of both lists is kept on the phone.
- Applying a file writes its values over the phone's. Before publishing, compare it with the phone and carry over any edit made there.
- One invalid field makes the app refuse the whole file, so a bad file can never be half applied.

## Upper, Lower and Full Body lists

`upper`, `lower` and `fullBody` are ordered lists of ids that already exist on other days. The Upper, Lower and Full Body days point at them, so history is shared. They are not part of the week. Leave a key out to keep its current list, or use `[]` to empty it. `upper` and `lower` need app version 2.11.0.

## Machine groups

`groups` puts several machines for one exercise behind one card with a dropdown, best first. Each machine keeps its own id, history, notes and targets.

- At least 2 members, all on the same day, and each exercise in one group only.
- `upper`, `lower` and `fullBody` may each name at most one member of a group.
- Leave `groups` out to keep the current groups, or use `[]` to remove them. The exercises stay.
