# Run Windows lock and sleep cycles in a virtual machine

The [Windows VM cycles workflow](../../../.github/workflows/windows-vm-cycles.yml) checks that Perchling's controls return after Windows locks or sleeps. It needs no person and no YouTube account. It runs on every push to `ci/windows-vm-cycles` that changes this folder. The commit under test is `CANDIDATE` in the workflow.

## What runs

1. `build` packages the candidate for both browsers and records the SHA-256 of each ZIP.
2. `image` downloads the Windows 11 Enterprise evaluation from Microsoft, checks its hash and installs it unattended from `image/`. The result stays in the repository's Actions cache. A new image is built only when a file in `image/` changes.
3. `cycles` starts one VM for each row in `plan.json`. A row names the browser, site, tab position, event and number of cycles.
4. `record` merges the results into the shape that `scripts/check-recovery.ts` reads.

Microsoft publishes no hash for the evaluation disc. The pinned hash comes from a public file index, and the workflow also requires that the download comes from Microsoft's own server.

The lock machines have four processors. The sleep machines have one, with QEMU's generic CPU model and the Hyper-V clock. In this VM, Windows often hangs while it wakes with several processors or with all of KVM's Hyper-V features. Without the Hyper-V clock it wakes, but each time read costs about 20 microseconds instead of 0.06 and the browsers starve. `result.json` records that cost as `clock` and the processor load before each cycle as `loadBefore`.

## How a cycle works

- The guest scripts start from the Run dialog, typed by the host. Each cycle starts once Windows has been idle for 15 seconds, or after four minutes.
- The test host types and clicks through the virtual keyboard and pointer. No automation tool is attached to the browser during a cycle.
- A lock is a call to `LockWorkStation` in the signed-in session. The host then reads the sign-in screen and types the password once the field is there.
- A sleep is the ACPI S3 state. The host waits for QEMU to report the suspended machine, then sends a wake event. A paused VM does not count.
- Each absence lasts more than 40 seconds, because both browsers stop an idle extension background after 30 seconds.
- `recorder.js` runs in the synthetic page and reports what the page sees. `extension.mjs` adds a probe that reads whether Alt+P is bound. Neither sends a message to the extension.
- The clock starts at the page's first visible report with the site's own controls in place. The host then clicks once and presses Alt+P once. `buttonMs` and `keyMs` run until the picker shows the playlist, with nothing clipping or covering its row.

A cycle counts only if Windows recorded it. A lock needs Security events 4800 and 4801, the session's lock flag and a changed input desktop. A sleep needs System events 42 and 107 and QEMU's suspended state. Without this evidence the cycle is inconclusive.

## Read the results

Each `result-*` artifact holds `result.json`, the raw page and session reports and screenshots. The `recovery-record` artifact holds the merged record and a table. The forced cases stay `not run` there, so the record as a whole reports a hold.

## What this does not cover

The pages are synthetic and nobody is signed in. The machine has virtual hardware and an evaluation edition of Windows. Repeat some cycles on a physical, signed-in computer before a release.
