# Troubleshooting

| What you see | What to do |
| --- | --- |
| Windows says *unknown publisher* | **More info → Run anyway** (the installer is not code-signed). |
| The **ChatGPT** chip is amber | Open the ChatGPT tab (Ctrl+2): sign in, or finish the check ChatGPT shows. Waiting articles go on by themselves. |
| ChatGPT does not work in the app | Untick **File → Run ChatGPT prompts in this app**; Automation Chrome then takes the prompts. |
| “WordPress login required” | Open the website's page. With a saved password the app signs in again by itself; a CAPTCHA or 2-step code opens a window for you. |
| Nothing starts | Check **Pause** in the top bar and the quiet hours in **Settings → Workflow**. |
| An article stopped | Its page says why and what to do. **Retry** continues it (finished steps are not repeated), and **Ask** explains the message. |
| “Clicked Send but no new message appeared” / “the prompt is not in this conversation” | The app presses Send again when ChatGPT did not take the prompt, and reloads the page to check the conversation when it is unclear. It never sends a prompt twice blindly: when it still cannot prove the prompt arrived, the article waits and **Retry** sends it once more. |
| A bulk-campaign line says **duplicate?** | When it is really a different article, press **Write anyway** under its reason. |
| A celebrity article has too few photos | Upload your own photos on the article's **Images** tab, then **Use my photos only** (no ChatGPT search) or **Regenerate images**. |
| “The worker keeps stopping … A worker process (PID …) still exists but its heartbeat is …s old” | Fixed in the versions after 3.3.106: update (**Help → Check for updates**). The worker now checks the process itself. An old lock whose number Windows gave to another program is taken over at once. A worker of the app that stopped answering is stopped first. **Logs** says which one happened. |
| Every article fails at **TITLES**: “no parseable “Recommended Title:” line”, and the log says “ChatGPT answer saved (68 chars)” | Fixed in the versions after 3.3.116 (ChatGPT scripts 3.5.11): answers with a source pill in the first sentence were read as their first line only. Update (**Help → Check for updates**), then select the failed articles in the **Article Queue** and press **Retry**. |
| Many **Safe Bio** articles fail at **FACT_CHECK**: “The fact check had no report (the JSON block at the end)”, although the log says “ChatGPT answer saved (7,000+ chars)” | Fixed in the versions after 3.3.125 (ChatGPT scripts 3.5.12): the header ChatGPT shows above a code block (“json”, “Copy code”) was read as part of the report, so it was not readable. Update (**Help → Check for updates**), then select the failed articles in the **Article Queue** and press **Retry**. Finished steps are not repeated; the fact check is asked once more. |
| **Approve despite review reasons…**, **Save as a template** or **Mark verified** does nothing in the desktop app | Fixed in the versions after 3.3.122: the desktop app cannot show the browser's question box, so the button asked for your reason in a box that never opened. Update (**Help → Check for updates**). The app now asks in its own window: type your reason and press the button. |
| “Reconnecting to the dashboard…” | The dashboard restarts by itself after a crash, usually within 30 seconds. |
| “This page ran into a problem” | **Try again** or **Reload the page**; your work keeps running in the background. If it comes back, **Copy details** and send them. |
| Anything else | **Help → Troubleshooting → Copy details for a report**, plus **Logs / Diagnostics → Download diagnostic bundle** (secrets removed). |

More in [Logs, Diagnostics and Recovery](Logs-Diagnostics-and-Recovery).
