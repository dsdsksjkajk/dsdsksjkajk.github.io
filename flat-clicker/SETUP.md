# Flat Clicker: one-time setup (about 3 minutes)

The game works straight away without any of this. These steps switch on logins, cloud saves, real players, chat and hiscores.
It uses the **same Supabase project and the same logins as Idle MMO**, so there is nothing new to create.

1. Supabase -> **SQL Editor -> New query**: paste all of `flat-clicker/setup.sql`, click **Run**. Safe to run again.
2. Commit and push the `flat-clicker` folder to `main`. The game is at https://dsdsksjkajk.github.io/flat-clicker/
3. Add this to the project list in the main `index.html`:

```html
    <li>
      <a class="proj" href="flat-clicker/">
        <span>
          <span class="proj-name">Flat Clicker</span>
          <span class="proj-desc">A FlatMMO-themed clicker: train skills, beat bosses, hunt Nessie. Uses your Idle MMO login.</span>
        </span>
        <span class="proj-tag">Play</span>
      </a>
    </li>
```

## Already set up before 25 Dec 2026?
Run `flat-clicker/setup.sql` again. It keeps everyone's progress and scores, adds the Ore rush and Kitchen rush hiscores and the world boss, and makes sure names can't be faked.

## Bringing your save over from Claude
In the Claude version: **Log tab -> Move your save -> Copy my code**. In the website version: paste it in the same place and press **Load this code**.

## Rules the database enforces
- Players can only read and write their own save.
- Names come from the login, so nobody can pretend to be someone else.
- Chat: one message every 2 seconds, 80 characters, and only the last 500 are kept.
- Hiscores are for fun. The game runs in the browser, so someone who knows how could send a fake score.

## Moderating
- Delete a message: **Table Editor -> flat_clicker_chat**, delete the row.
- Remove a fake score: **Table Editor -> flat_clicker_players**, delete the row.
- Ban someone from online play and the hiscores (they can still play offline), in the SQL Editor:
  `insert into public.flat_clicker_bans select id from auth.users where email = 'u_<their username, lowercase>@dsdsksjkajk.github.io';`

## Updating the game
After changing `config.js` or `online.js`, bump the `?v=` number at the bottom of `index.html` so browsers fetch the new one.
