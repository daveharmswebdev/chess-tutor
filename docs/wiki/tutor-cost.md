---
title: The tutor's cost is counted, shown and kept to a monthly budget
promises: [NFR-4, NFR-5]
state: at-risk
claims:
  - { text: "We promised to aim for under $25 a month on the tutor's AI, with a firm limit of $30, and to count what it costs", evidence: promise }
  - { text: "The app now shows that cost, and at $25 it pauses coaching until the next month", evidence: pause }
  - { text: "But its count misses some spending, such as our automatic tests of the tutor, so the real total can pass $25", evidence: missed }
  - { text: "We still need to confirm that the $30 limit is set at Anthropic, the company that bills us for the AI", evidence: limit }
sections:
  promise:
    sources:
      - { kind: requirement, id: NFR-4 }
      - { kind: requirement, id: NFR-5 }
      - { kind: requirement, id: BR-4 }
  pause:
    sources:
      - { kind: file, path: config/tutor.json, pointer: budget.monthlySoftCapUsd }
      - { kind: file, path: apps/server/test/budget.test.ts }
      - { kind: file, path: apps/web/test/tutor-spend.test.ts }
      - { kind: pr, number: 137 }
      - { kind: pr, number: 139 }
  missed:
    sources:
      - { kind: file, path: .github/workflows/evals.yml }
      - { kind: pr, number: 137 }
      - { kind: file, path: packages/tutor/src/session.ts }
      - { kind: file, path: config/models.json, pointer: pricingPerMTok }
  limit:
    sources:
      - { kind: requirement, id: NFR-4 }
      - { kind: issue, number: 9 }
      - { kind: issue, number: 90 }
      - { kind: file, path: apps/server/src/budget.ts }
affirmed:
  by: "The owner"
  at: "2026-12-07"
  commit: "0004756f294e8df504883c8f9663f8c8ffee337d"
  wording: "60dc4a85"
  fingerprints:
    "requirement:NFR-4": "229f64d8"
    "requirement:NFR-5": "303aed3f"
    "requirement:BR-4": "a1116183"
    "file:config/tutor.json#budget.monthlySoftCapUsd": "b7a56873"
    "file:apps/server/test/budget.test.ts": "f54aef53a69193fa1ed14ec1dfc0bb7a26348bb2"
    "file:apps/web/test/tutor-spend.test.ts": "d34189bffb036b6995a04cae1568116b0df14f07"
    "pr:137": "MERGED"
    "pr:139": "MERGED"
    "file:.github/workflows/evals.yml": "2befd14e90c0c0d403449c3ffcfc1d79bc3ce78f"
    "file:packages/tutor/src/session.ts": "da379ec7eda1c1ca21f882e1e75d445c0c6a4854"
    "file:config/models.json#pricingPerMTok": "2a5375be"
    "issue:9": "CLOSED"
    "issue:90": "CLOSED"
    "file:apps/server/src/budget.ts": "5fe26d74e8158296d8e805b829e92139759014b4"
---
# The tutor's cost is counted, shown and kept to a monthly budget: at risk

We promised to aim for under $25 a month on the tutor's AI, with a firm limit of $30, and to count what it costs. The app now shows that cost, and at $25 it pauses coaching until the next month. But its count misses some spending, such as our automatic tests of the tutor, so the real total can pass $25. We still need to confirm that the $30 limit is set at Anthropic, the company that bills us for the AI.

## We promised to aim for under $25 a month on the tutor's AI, with a firm limit of $30, and to count what it costs
<!-- section: promise -->

Running costs must stay a small part of the owner's monthly AI budget. So the $25 target and the $30 limit cover everything we spend on the AI, and the cost is to be added up for each game and each month.

This page has no figure for any month's total so far, so it can't say whether the target has been met.

## The app now shows that cost, and at $25 it pauses coaching until the next month
<!-- section: pause -->

A line on the game page shows what the tutor has cost in this game and this month, next to the $25 budget. The month's figure covers every game, including demo games, and it survives a restart.

When the month's count reaches $25, the tutor starts no new help. The page says why and when coaching comes back, and you can keep playing. A reply already on its way is still shown, so the count can end a little above $25. Coaching comes back by itself on the 1st of the next month, at midnight UTC.

## But its count misses some spending, such as our automatic tests of the tutor, so the real total can pass $25
<!-- section: missed -->

- **Our automatic tests.** When we propose a change that could affect the tutor, we test it by asking the AI real questions, and that costs money. The run for one recent change cost about $0.90. Each run stops asking new questions once it has spent $2, but nothing limits the number of runs in a month.
- **Replies cut short.** If you move on while the tutor is still answering, the part it was in the middle of isn't counted.

The figure on the page is also our own sum, worked out from a price list we keep. It isn't Anthropic's bill.

## We still need to confirm that the $30 limit is set at Anthropic, the company that bills us for the AI
<!-- section: limit -->

The limit has to be set by hand in our Anthropic account, and nobody has confirmed that it's there or that it's $30. We know only that some limit was in place in November: on 18 November 2026, Anthropic refused one of our test runs because a spending limit had been reached.

It matters because it's the safety net. If the app can't read its own records of past spending, it keeps coaching and relies on Anthropic's limit.
