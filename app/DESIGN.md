# Designing the page

One set of files serves both sites, Only Vault AI and the Minds-only page, so a design change shows on both.

## What to edit

| File | What it is | Edit freely? |
|---|---|---|
| `src/style.css` | All colors, fonts, spacing, cards, phone layout and dark mode | **Yes.** Keep the one rule below. |
| `index.html` | The page's sections, headings and wording | **Yes**, but keep the hooks below. |
| `public/img/` | Images, including the app logos in `public/img/ai/` | Yes. Keep the file names, or tell a developer. |
| `src/main.ts` and everything else in `src/` | The cards built in code, and all the logic | **No.** Ask a developer, or send a mockup. |

**Brand colors** are named once at the top of `style.css` (`--accent`, `--ink`, the backgrounds and so on), in a light set and a dark set. Changing them there restyles the whole page.

**Cards built in code** can still be restyled from `style.css` through their classes:
- AI cards: `.card`, `.badge`, `.ai-card`;
- document cards: `.doc`, `.doc-fields`;
- persona cards: `.persona-card`;
- manage-page boxes: `.panel`.

## Keep these, or the page breaks

- **This rule in `style.css`:** `[hidden] { display: none !important; }`. The page hides and shows steps, panels and messages with it.
- **Every `id="..."` in `index.html`.** The code finds about 75 elements by id. You can move them, wrap them, restyle them or change their text. Don't delete or rename them.
- **These classes in `index.html`:**
  - `class="soft"` in the main heading;
  - `fold` and `fold-toggle` on the "Show all" boxes;
  - the buttons inside `#where-box`;
  - `class="panel"` on the manage-page cards.

`npm test` checks all of these, so a missing one fails there, not on the live page.

## Run it on your computer

You need [Node.js 22](https://nodejs.org) and git.

```bash
git clone --branch claude/peaceful-albattani-mvpz0o https://github.com/wardumb-t3/only-vault-ai && cd only-vault-ai/app && npm ci
```
```bash
npm run dev
```

Open the address it prints (usually http://localhost:5173). Changes to `style.css` and `index.html` show up as you save.
- **The setup steps** work with sample data and need no account.
- **The manage page** (`?manage`) needs a sign-in with a testnet Terminal 3 account that has credits.
- **To see the Minds-only version,** add `"ais": ["minds"]` to `public/only-vault.json` while you work. Don't commit that change.

## Check and hand back

Before you send changes, run:

```bash
npm test && npm run build
```

Both must pass. Then push a branch and open a pull request, or send the changed files to a developer. Also check the page:
- at phone width (about 375px);
- in dark mode (your system setting).
