# Synthetic Program preview fixture

This fixture is fictional and contains no CityOS tracker records or credentials. The board key
is `DEM`; its ticket links resolve only to the synthetic `DEM-*` ticket files included here.

`clara/` is the contents of a Clara `.clara` storage directory. It is a manual visual-review
fixture and its config, portfolio and bundled ticket links are checked by
`test/unit/program/demo-fixture.test.ts`; Program browser E2E
tests use their own isolated in-memory boards. It can be copied into a new, disposable board
for manual review. The program intentionally
contains a standalone item, a missing `DEM-99` link, one stale copied ticket snapshot, a
known and an unknown progress value, recorded sources, and typed relationships. The root marks
its inventory incomplete, so the sample does not claim to represent the whole program.

The contents are sample data only. Do not connect them to a CityOS tracker or use them as a
source of project status.
