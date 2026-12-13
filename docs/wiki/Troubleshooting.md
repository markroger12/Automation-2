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
| “Reconnecting to the dashboard…” | The dashboard restarts by itself after a crash, usually within 30 seconds. |
| “This page ran into a problem” | **Try again** or **Reload the page**; your work keeps running in the background. If it comes back, **Copy details** and send them. |
| Anything else | **Help → Troubleshooting → Copy details for a report**, plus **Logs / Diagnostics → Download diagnostic bundle** (secrets removed). |

More in [Logs, Diagnostics and Recovery](Logs-Diagnostics-and-Recovery).
