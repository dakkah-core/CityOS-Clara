# Local development preview

From this checkout, after installing its lockfile-pinned dependencies, run:

```sh
npm run dev:preview
```

The command creates a **new temporary board** and prints its location and a loopback-only URL.
Open the complete printed link in a browser when you want to use it; the link carries a temporary
access key. The command does not open a browser, reuse another preview, read the CityOS tracker
master, or connect to a production service. The key remains the same when the preview backend
reloads, and changes on the next launch. Treat the printed link as a credential for this board.

Vite reloads browser source changes, while changes under `library/` or `server/`, or to the preview
backend script, restart only this preview's backend. It keeps the temporary board and the same
backend port and key. In-flight requests may fail while it restarts; retry after it is ready.
If the port is taken during restart, the backend reports the failure; the command does not stop
another process. The Vite server validates the original loopback Host and same-origin request
before proxying the API, and the backend still requires its key.

Press Ctrl-C, or enter `q` and press Enter, to stop. The command stops only its own server and
retains the temporary folder, including board data and Vite's temporary cache; its final message
prints that folder. There is no automatic cleanup. A new launch creates a different board rather
than reopening it. This is a local development tool, not a production server or a proof of CityOS
integration. Its isolated backend does not configure Git, pull, review landing or terminal launch
adapters, and it does not start or authenticate a real AI provider. Approving and landing work is
explicitly refused by this preview rather than marking a ticket approved without a landing.
