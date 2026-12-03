# Domain docs

How the engineering skills read this repo's domain documentation while they explore the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root, or
- **`GLOSSARY-MAP.md`** at the repo root if it exists: it points at one `GLOSSARY.md` per context. Read each one relevant to the topic.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in. In multi-context repos, also check `src/<context>/docs/adr/` for context-scoped decisions.

If any of these files don't exist, **proceed silently**. Don't flag their absence, and don't suggest creating them upfront. The `/domain-modeling` skill creates them when a term or decision gets resolved. `/grill-with-docs` and `/improve-codebase-architecture` reach it.

## File structure

Single-context repo (most repos):

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

Multi-context repo, marked by a `GLOSSARY-MAP.md` at the root:

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← system-wide decisions
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← context-specific decisions
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary lists under _Avoid_.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use, so reconsider, or there's a real gap, so note it for `/domain-modeling`.

## Keep ADRs current

The code says what the extension does and stays the source of truth for it. An ADR adds why. When the code moves on from an ADR, write a new ADR for the new decision, list the old approach under its Considered options ("we did this, and dropped it, because…"), and delete the old ADR. Git keeps it. Delete any ADR that fails the bar too. A decision earns an ADR only when it is hard to reverse, surprising without context, and the result of a real trade-off. ADRs keep their numbers and carry no status line.

## Flag ADR conflicts

If your output contradicts an existing ADR, say so instead of overriding it without a word:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
