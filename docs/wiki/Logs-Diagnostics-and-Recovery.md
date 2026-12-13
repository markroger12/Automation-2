# Logs, Diagnostics and Recovery

## Logs

Application, worker, extension and browser logs, filtered by level, category and task. Secrets are removed before anything is stored.

![Logs](images/logs.webp)

## Logs / Diagnostics

The live state of the worker, the queue, the WordPress sessions and ChatGPT, the checks you can run, failed stages, **failing page snapshots** (what the ChatGPT page showed when a step failed — never the page text) and **page structure copies** to send to the developer. **Download diagnostic bundle** (secrets removed) and **Back up database + media**.

![Diagnostics](images/diagnostics.webp)

## Recovery Center

Stalled jobs and actions whose outcome could not be proven — a sent prompt without a saved answer, a WordPress create without an acknowledgement — wait here. Nothing is retried blindly: verify, then resume from the saved checkpoint, or retry. Articles running with no update for 30+ minutes get **Resume from &lt;stage&gt;** — finished stages are not repeated.

![Recovery Center](images/recovery.webp)
