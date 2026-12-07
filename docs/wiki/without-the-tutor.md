---
title: When the tutor can't answer, the game goes on
promises: [NFR-9]
state: kept
claims:
  - { text: "We promised that if the tutor can't answer, you can keep playing without it and the page tells you why, and that's how the app works today", evidence: goes-on }
  - { text: "We know this from tests that imitate the failures, not from a real outage", evidence: tested }
  - { text: "Coaching usually comes back by itself, but if our access to the AI is refused, it stays off until we restart the app", evidence: comes-back }
sections:
  goes-on:
    sources:
      - { kind: requirement, id: NFR-9 }
      - { kind: file, path: apps/server/src/coaching.ts }
      - { kind: file, path: apps/web/test/tutor-panel.test.ts }
      - { kind: pr, number: 137 }
      - { kind: pr, number: 139 }
  tested:
    sources:
      - { kind: file, path: apps/server/test/tutor.test.ts }
      - { kind: file, path: apps/server/test/budget.test.ts }
      - { kind: file, path: packages/tutor/test/errors-spend.test.ts }
  comes-back:
    sources:
      - { kind: file, path: apps/server/src/coaching.ts }
      - { kind: file, path: apps/server/test/tutor.test.ts }
      - { kind: file, path: apps/server/test/budget.test.ts }
affirmed:
  by: "The owner"
  at: "2026-12-07"
  commit: "0004756f294e8df504883c8f9663f8c8ffee337d"
  wording: "52e325a3"
  fingerprints:
    "requirement:NFR-9": "7bc85344"
    "file:apps/server/src/coaching.ts": "65976cea099d8df5294c621fb79bac0d83bb1912"
    "file:apps/web/test/tutor-panel.test.ts": "8f69105aa936b653cc00849c65caabe7274ed4f8"
    "pr:137": "MERGED"
    "pr:139": "MERGED"
    "file:apps/server/test/tutor.test.ts": "fed862cf2e0115ece7417066f478d182af22540f"
    "file:apps/server/test/budget.test.ts": "f54aef53a69193fa1ed14ec1dfc0bb7a26348bb2"
    "file:packages/tutor/test/errors-spend.test.ts": "496a96f92d21a980405b47cc132905721a5a2039"
---
# When the tutor can't answer, the game goes on: kept

We promised that if the tutor can't answer, you can keep playing without it and the page tells you why, and that's how the app works today. We know this from tests that imitate the failures, not from a real outage. Coaching usually comes back by itself, but if our access to the AI is refused, it stays off until we restart the app.

## We promised that if the tutor can't answer, you can keep playing without it and the page tells you why, and that's how the app works today
<!-- section: goes-on -->

The tutor relies on an AI service run by another company, Anthropic. The game doesn't wait for it. The reason appears in the tutor's part of the page:

| What went wrong | What the page says |
|---|---|
| The AI service can't be reached | The tutor could not be reached. The game goes on; try Hint again later. |
| We've sent it too many requests | The tutor is busy right now (rate limited). Try Hint again in a minute. |
| Anthropic says we've reached a spending limit | The tutor has reached its spending limit, so it can't answer right now. You can keep playing. |
| Anthropic refuses our access | Coaching is off: the API key was rejected. |

The tutor can also be away because [our own monthly budget](tutor-cost.md) is used up. The page says that too.

## We know this from tests that imitate the failures, not from a real outage
<!-- section: tested -->

The tests put a stand-in in place of the AI service and make it fail in each of these ways. They check that the page gets a message, and that the failure is recognised for what it is.

On playing without the tutor, they check that:

- the bot replies while the tutor is still working
- a new game can be played after our access is refused
- a whole game can be played to checkmate while the monthly budget is used up

## Coaching usually comes back by itself, but if our access to the AI is refused, it stays off until we restart the app
<!-- section: comes-back -->

When the service is down, busy or over its spending limit, the app leaves coaching on. The tutor tries again at the next key moment, or when you press Hint. Until the problem clears, each try fails and the message comes back.

Refused access is different: the app stops asking in every game. Someone has to put the access right and restart the app.
