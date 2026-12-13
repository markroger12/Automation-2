# Privacy and Safety

- **Local only.** Everything runs on your PC. The dashboard listens on this PC only (127.0.0.1) and accepts no requests from other websites; there is no cloud service and no account to create.
- **Passwords.** WordPress passwords are stored encrypted (AES-256-GCM) in the data folder — never in the database, a log, a backup or a report, and never shown again. They are typed only into your website's own login page, and a refused password is not tried again until you change it.
- **CAPTCHAs and checks** are never solved by the app; they are left to you.
- **Drafts by default.** Nothing is published without the website's own publishing permission, and a live post is updated only with your approval and the typed `UPDATE LIVE POST`.
- **ChatGPT** is used only through your own signed-in ChatGPT tab — never through the OpenAI API. Google is used through your own Search Console sign-in. Web search uses the licensed Serper API, only with your key.
- **The help assistant's** Gemini key is stored encrypted like the passwords; each question sends only a short, secret-free status of the app.
- **Logs and diagnostic bundles** remove cookies, tokens, keys and passwords.
- **Your data folder** holds your articles, settings, encrypted sign-ins and browser profiles. Treat it like a password. **Logs / Diagnostics → Back up database + media** makes a backup at any time; updates and uninstalling never delete it.
