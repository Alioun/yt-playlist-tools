# How should the first public release work without a beta?

Type: grilling
Status: open
Labels: wayfinder:grilling
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)
Blocked by: 11

## Question

Use the [release evidence](11-release-evidence.md) to identify assumptions that depend on the first beta.

Before any version bump, how should Perchling prevent development signing from issuing a version above the public release? Determine how to verify the workflow on the target branch before treating a manual run as a rehearsal.

How should the [first-release check](../../../scripts/release-meta.sh) and [release workflow](../../../.github/workflows/release.yml) accept 2.0.0 directly while still rejecting 1.5.0, accidental releases and downgrades?

The offline check below currently reports `release=false`. The future [release tests](../../../scripts/release-meta.test.sh) should expect `release=true`, `channel=stable`, `kind=major` and `previous=1.4.5` for the first 2.0.0 push to `main`. Publication stays off on `dev` and automatic Chrome submission stays off at launch.

```sh
bash scripts/release-meta.sh --version 2.0.0 --tags "" --event push --ref refs/heads/main
```

Specify a rehearsal that stops before submission. Cover Firefox signing for the existing listing, reviewer material, source archives, release notes, privacy dates and Pages output without a beta feed entry. Include tests for skipped, repeated and failed submissions.

Establish how to create or reuse the Chrome Web Store item, submit it for review and hold publication until Firefox has been stable for seven days. Cover a Firefox fix during review. Decide which [checklist](../../../RELEASING.md), tests, store copy and release decisions must change before the release workflow runs.
