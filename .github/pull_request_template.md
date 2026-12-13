## What this app does

<!-- One or two sentences: what the app does and for whom. -->

## Pages and servers it uses

<!-- Which sites the app runs on (page scripts), and every server it sends requests to, with the reason. Write "none" if none. -->

## Checklist

- [ ] All changes are inside `package/extension/apps/<id>/`, plus the app's entry in `package/extension/core/apps.js`.
- [ ] No npm, no build step, no external libraries, no remote code.
- [ ] The user's data stays on their computer (no analytics, no payment or card data, no page content sent anywhere).
- [ ] Every user-visible text has a Portuguese entry in `translations.js`.
- [ ] Tried in Chrome (Load unpacked), in English and in Português, and turning the app off removes everything it added.
- [ ] `node --check` passes and `python dev/security_check.py --base origin/main` shows no ERROR.
- [ ] Code, comments, commit messages and this description are in English, without co-author or AI credit lines.
