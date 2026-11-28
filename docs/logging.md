# Searching the logs (Grafana Cloud)

The live server sends every log line to Grafana Cloud Logs (Loki), as well as to Render's own log viewer (IR-11, #81). The logs are private to the developer. The client dashboard never reads them (NFR-15). They hold no secrets, chat text or anything a player typed: secret-named fields and headers are redacted, and errors lose their headers and request details. Game IDs and UCI moves are allowed (NFR-17).

## Turning it on

Shipping is on only when all three variables are set on the Render service (NFR-12). Locally, in tests and in CI they are unset, so nothing is sent.

| Variable | Where to find it |
|---|---|
| `GRAFANA_LOKI_URL` | Grafana Cloud → your stack → Loki → Details. Paste the URL as shown; only its origin (`https://logs-prod-XXX.grafana.net`) is used. |
| `GRAFANA_LOKI_USER` | The same page: the numeric user (instance ID). |
| `GRAFANA_LOKI_TOKEN` | An access-policy token with the `logs:write` scope. |

If only one or two are set, the server logs one warning that names the missing ones and sends nothing. Lines go out in batches every 5 seconds. If Grafana can't be reached, that batch is dropped with a message on stderr, and the server keeps running.

## Labels and fields

- **Stream labels:** `app="chess-tutor"`, `env` (from `APP_ENV`), `level` (`debug`, `info`, `warning`, `error`, `critical`) and `hostname` (the Render instance, which changes with each deploy). Start queries from `{app="chess-tutor"}`, and filter levels with the label: `{app="chess-tutor", level=~"warning|error"}`.
- **Line:** the pino JSON object. Use `| json` to filter on its fields: `gameId`, `uci`, `keyMoment`, `kind`, `questionId`, `reason` and `msg`. A `bot move` line also has `source` (`explorer` or `engine`), `ms`, `strength`, and either `games`, `totalGames` and `share` (book moves) or `fallbackReason` (engine moves), plus `lossCp`, `blunder` and `candidates` when the bot weakened its move (below 1320). A `key-moment detection` line also has `by` (`player` or `bot`) and the numbers behind the decision: `cpLoss` or `gainCp` with the `thresholdCp` it crossed, or `line` and `expectedCount` when the opponent left the book. A quiet move carries the detector's measured loss as `cpLoss`, with the `thresholdCp` it stayed under (`blunderCp` for your moves, `punishCp` for the bot's), so you can see near misses. The line's own numeric level (30 info, 40 warn, 50 error) becomes `level_extracted` after `| json`, because `level` is already a label.

## Saved queries

| What | Query |
|---|---|
| Every error | `{app="chess-tutor", level="error"}` |
| Errors and warnings, with the message | `{app="chess-tutor", level=~"warning\|error"} \| json \| line_format "{{.msg}} {{.gameId}}"` |
| One game, start to finish | `{app="chess-tutor"} \| json \| gameId="<id>"` (the ID is in the address bar: `/games/<id>`) |
| Key moments found | `{app="chess-tutor"} \| json \| msg="key-moment detection" \| keyMoment != ""` |
| Blunders, with how much they lost | `{app="chess-tutor"} \| json \| msg="key-moment detection" \| keyMoment="player_blunder"` (shows `cpLoss` and `thresholdCp`) |
| Near misses: quiet moves that lost over 100 cp | `{app="chess-tutor"} \| json \| msg="key-moment detection" \| keyMoment="" \| cpLoss > 100` (shows `cpLoss`, `thresholdCp` and `by`) |
| Every bot move | `{app="chess-tutor"} \| json \| msg="bot move"` |
| Bot moves over 2 s (NFR-3) | `{app="chess-tutor", level="warning"} \| json \| msg="bot move"` (or `\| ms > 2000`) |
| Weakened bot blunders | `{app="chess-tutor"} \| json \| msg="bot move" \| blunder="true"` |
| Takebacks | `{app="chess-tutor"} \| json \| msg="takeback"` |
| Slow engine analyses (over 1 s, NFR-2) | `{app="chess-tutor"} \| json \| msg="engine analysis"` (shows `source`, `ms`, `depth`, `multiPv`; faster ones are debug, see below) |
| Engine analysis failures | `{app="chess-tutor"} \| json \| msg="engine analysis failed"` |
| Opening-database lookups that went to Lichess | `{app="chess-tutor"} \| json \| msg="explorer lookup"` (shows `cache`, `ms`, `status`) |
| Lichess rate limiting (429) and outages | `{app="chess-tutor", level="warning"} \| json \| msg="explorer lookup"` (shows `status`, `unavailable`, `backoffMs`) |
| Key-moment detection failures | `{app="chess-tutor"} \|= "key-moment detection failed"` |
| How often detection failed, per hour | `sum(count_over_time({app="chess-tutor"} \|= "key-moment detection failed" [1h]))` |
| Tutor failures, by reason | `sum by (reason) (count_over_time({app="chess-tutor"} \| json \| msg="tutor failed" [1d]))` |
| Bot problems | `{app="chess-tutor"} \|~ "bot (failed\|returned an illegal)"` |
| Health check failures (outages) | `{app="chess-tutor"} \| json \| msg="health check failed"` (a passing check writes nothing, #100) |
| Server starts (deploys and restarts) | `{app="chess-tutor"} \|= "game server ready"` |

The free tier keeps logs for 14 days and allows 50 GB a month. This app writes far less than that.

**Debug lines (#104).** An engine analysis that took 1 s or less, and an opening-database lookup served from the cache (`cache` is `hit`, `shared` or `cooldown`), are logged at debug. The default `LOG_LEVEL` is info, so these lines aren't shipped. Set `LOG_LEVEL=debug` on Render for a while to see every analysis and every cache hit. It is noisy: about two analyses per move.
