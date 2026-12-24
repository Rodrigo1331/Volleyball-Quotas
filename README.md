# Volleyball Quotas

Small phone app (installable web app / PWA) to track who has paid the monthly volleyball fee.
The interface is in Portuguese.

<p>
  <img src="docs/month.png" width="280" alt="Month screen">
  <img src="docs/edit-person.png" width="280" alt="Editing one person's amount">
</p>

- **Pessoas**: everyone who plays. Each person is a *membro permanente* (pays the monthly fee)
  or an *extra* (pays per session). Archive people who stop playing; their history is kept.
- **Mês**: one list per month. Creating a month adds every active permanent member automatically
  and copies the previous month's prices. Extras are added by hand with their number of sessions.
- **Prices per month**, either:
  - *Quota fixa*: every permanent member pays the same fixed amount, or
  - *Total a dividir*: a total for the month (e.g. the court rent) split evenly among that month's
    permanent members, rounded **up** to the cent.
  - Extras always pay *sessions × price per session*.
- Any person's amount can be **adjusted** for one month (discount, etc.). This doesn't change
  anyone else's amount. In *total* mode the app shows how much the adjustments leave uncovered.
- **Debts carry over**: anything left unpaid shows up in later months next to the person's name
  (or in "Dívidas anteriores" if they're not in that month), is included in the WhatsApp list,
  and can be marked as paid from there in one tap.
- **Personal WhatsApp reminders**: each person who owes gets a ready-made message with their name,
  what they owe this month and any older debts (editable before sending). With a phone number saved
  (optional, `912 345 678` assumes +351; on Android it can be picked from the phone's contacts in Chrome; not in Brave, which can't get that permission), it opens their WhatsApp chat with the text typed in, also from a
  button right on the list; without one, WhatsApp asks who to send it to.
- **Resumo** (yearly summary): received / expected / missing for the year, a month-by-month chart of
  received vs. expected (tap a month for its numbers, or open it), the same as a table, and everyone who
  still owes anything from any year, with the total.
- **Notes** per person per month ("paga para a semana", "pagou em dinheiro ao João"): shown under the
  name, in the person's history, with their carried-over debts and in the Resumo debt list. Private:
  never included in WhatsApp messages or the copied list.
- **Excel export** per year (button at the bottom of Resumo): `Volleyball Quotas 2026.xlsx` with a summary
  sheet (totals as formulas), a person × month grid (green = paid, red = unpaid) and every payment with
  filters. Notes and phone numbers are not exported.
- Tap the circle to mark paid / unpaid. "Copiar lista de quem falta pagar" copies a ready-to-paste
  WhatsApp message.

There is no login. Only expose it on a private network (Tailscale / LAN).

## Stack

Node 26 (runs the TypeScript directly), Fastify, SQLite (`node:sqlite`), React 19, Vite, Tailwind 4.
Money is stored as integer cents. The pricing rules live in [`shared/pricing.ts`](shared/pricing.ts)
and are used by both the server and the app.

## Running

```sh
docker compose up -d --build      # http://<server>:8080, data in ./data/quotas.db
docker compose logs --tail 20
```

Installing on the phone needs HTTPS. If the server is on [Tailscale](https://tailscale.com), it can provide it:

```sh
sudo tailscale serve --bg --https=443 http://127.0.0.1:8080
# → https://<machine>.<tailnet>.ts.net  (open on the phone, then "Add to Home screen")
```

## Development (no Node on the host, so via Docker)

```sh
docker run --rm -it -v "$PWD":/app -w /app --user $(id -u):$(id -g) -e HOME=/tmp node:26-slim npm test
docker run --rm -it -v "$PWD":/app -w /app --user $(id -u):$(id -g) -e HOME=/tmp node:26-slim npx tsc -p tsconfig.json
```

## Backups

`scripts/backup.sh` (cron: daily 03:15 and at every boot) copies a consistent snapshot to
`~/Sync/Shared Folder/Backups/volleyball-quotas/` (a Syncthing folder, so copies land on other devices too) and keeps 30.
Both paths can be changed with `QUOTAS_DB` / `QUOTAS_BACKUP_DIR`. Crontab:

```
15 3 * * * $HOME/volleyball-quotas/scripts/backup.sh >> $HOME/.local/state/quotas-backup.log 2>&1
@reboot sleep 90 && $HOME/volleyball-quotas/scripts/backup.sh >> $HOME/.local/state/quotas-backup.log 2>&1
```

To restore: `docker compose down`, copy a backup to `data/quotas.db` (delete any `quotas.db-wal`/`-shm`), `docker compose up -d`.
