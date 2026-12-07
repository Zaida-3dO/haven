---
title: How the Example household runs
subtitle: Bills, the house, the smart home and the machines, in one place
icon: home
last-checked: 2026-12-01
glossary:
  - term: NAS
    means: The always-on storage box that runs the family apps and keeps the backups.
    see: nas-and-apps
  - term: Direct debit
    means: A bill that is paid automatically from a bank account each month.
    see: house/bills
  - term: Hub
    means: The small box that lets the smart lights and sensors talk to the phone app.
    see: smart-home
map-nodes:
  - id: phones
    label: Phones
    subtitle: Everyone's phone and tablet
    icon: phone
    connects: [nas, outside]
  - id: nas
    label: The NAS
    subtitle: Runs the family apps
    icon: nas
    connects: [phones, outside]
  - id: outside
    label: The internet
    subtitle: Where the providers live
    icon: globe
    connects: [nas, phones]
---

This is an example guide. Pick an area below and click down to the thing you need.

## Where to start

- Something wrong right now? Open [[If someone is away]].
- A bill to pay? Open [[Bills]].
- Lights not working? See [[Lights]].

==Owner to fill: the glossary has not been written yet==
