# Synthetic Program exchange

`source.json` contains source record IDs and fields. `mapping.json` explicitly binds the existing workstream, creates a child, source and directed relationship, and maps references through those bindings. `target.json` is a synthetic v1 portfolio with an extension to preserve.

Run the read-only preview from the repository root.

```text
npx tsx scripts/program-tracker/preview-exchange.ts --source test/fixtures/program-exchange/source.json --mapping test/fixtures/program-exchange/mapping.json --target test/fixtures/program-exchange/target.json --namespace synthetic --revision r1 --observed-at 2026-12-15T00:00:00Z
```

The command prints identifiers, field dispositions, hashes and validation issues. Exit 0 means the proposed graph validates, exit 2 means the plan has conflicts, and exit 1 means the input could not be read or validated. It never changes the supplied files. The full plan used by the unit tests contains the original and proposed bytes and needs appropriate handling. These fixtures do not establish a CityOS source mapping.
