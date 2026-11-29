# How AI was used to build Homing

Homing was built by one developer working with **Claude Code**, an AI coding agent, in a cloud session during the hackathon. This file says plainly who did what, so judges and users can weigh the work.

## The split

**The developer decided:**

- to enter Heads Up, and to pick Homing from three researched ideas (the others were a waiter-call pager and a lab-protocol runner);
- the working rules: test everything for real, keep private notes out of git, privacy first, and ask before touching any server or pushing;
- the name, the Telegram bot, the hosting, and every push and deploy.

**Claude Code did, under those rules:**

- **Research.**
  - Read the event rules and all 209 builds already in the gallery (through the gallery's API), to find a moment nobody had covered. About 60 entries were Telegram inbox apps and about 60 were crypto dashboards; none of their public descriptions mentioned Telegram live location.
  - Read the Even Hub docs and SDK type definitions.
- **Feasibility spikes before building.**
  - Ran the official template in the Even Hub simulator, headless.
  - Found that the simulator has no location or IMU service. That is why the wearer's own Telegram live location became a supported source of position.
  - Found that a plain browser still gets an SDK bridge object, which is why the app checks for the real host.
- **Core.** The geometry, the lens view model and the demo walk, with 30 tests.
- **Server.** The Telegram bot, the store, the HTTP API and speech-to-text, tested against a local fake of the Bot API, with 36 tests.
- **Glasses app.**
  - The controller, the G2 renderer, the browser preview lens and the phone companion page, with 15 tests.
  - An end-to-end run in the real Even Hub simulator, driven through its automation API, with a screenshot of every step.
- **Breaking it.**
  - An internal attack audit ([audit.md](audit.md)): 5 findings. Each exploit was written as a test first, shown to succeed, then fixed and re-run.
  - Dependency advisories in dev tooling were cleared by upgrading.
- **Docs and deployment kit.** This README, the deploy guide and scripts, and the landing page.

## How the AI's work was checked

- Nothing counted as done without evidence: tests, simulator screenshots, and a release build made from `git archive` and run.
- Every commit passed `pnpm check` (lint, types, tests, builds).
- Bugs found along the way were kept and fixed in their own commits. For example: invites were tied to one device rather than to the wearer, and pairing codes could be guessed through the bot.
- The developer reviewed the plan and set the direction at each gate.

## What AI did not do

- It never saw the bot token or any API key. Those go into the server's root-only secrets file, which only the developer fills in.
- It did not deploy, push, or post anything. The developer pushed the repository and ran the deployment.
- It did not run against real users: all Telegram traffic in tests went to a local fake Bot API.
