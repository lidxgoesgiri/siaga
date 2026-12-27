# A server of a desk's own

The console, the API and a database on one machine, behind a sign-in per person. A run stays open for 30 days or until somebody ends it, everybody at the desk works in the same queue, and each action carries the name of the person who took it.

## Set it up

You need a machine with Docker, and a public name that points to it. Without a name it runs on `localhost`, for a look.

```bash
git clone https://github.com/lidxgoesgiri/siaga.git && cd siaga/infra/desk
SIAGA_SITE=siaga.example.org ./setup.sh dewi     # asks for a password, writes .env and users
docker compose up -d --build
```

Open `https://siaga.example.org`. The web server gets the certificate for that name by itself, which needs ports 80 and 443 open to the internet. On `localhost` it signs one of its own, and the browser warns about it.

Then check it from outside. The script tries every way in without a sign-in, starts a run, sends a report, acts on it and ends the run:

```bash
SIAGA_PASSWORD='…' ./check.sh https://siaga.example.org dewi
```

At rest the three containers take about 300 MB of memory.

## Who can open what

| Address | Who |
|---|---|
| `/console`, `/v1/*`, `/mcp` | People with a sign-in. Whatever shows a message or acts on one is here |
| `/report/<key>` | Whoever has the link of a run: they can send a report and see nothing else |
| `/team/<key>` | Whoever has the link of a team: they see what the desk assigns to that team in this run, and answer for the team |
| `POST /v1/messages` | A program with the `SIAGA_INGEST_TOKEN` of `.env` |
| `/healthz` and the landing page | Everybody. They hold no data |

- **Add a person, or change a password:** `./setup.sh budi`, then `docker compose restart web`.
- **Take a person out:** delete their line in `users`, then `docker compose restart web`.
- **A screen on the wall:** a name that starts with `watch-` can look, but not act. It does not get the links of the teams either.
- Everybody else can do everything, ending a run included. There are no finer roles.
- The browser asks for the password once and forgets it when it is closed. There is no button to sign out.
- The API itself knows no passwords. It takes the name from the header `X-Siaga-User`, which the web server sets on each request and which nobody can send past it. A desk with a sign-in of its own can put that in front instead: it has to overwrite this header.

## Work in it

Somebody starts a run, with a list or empty. The others find it under "Open now" when they open the console. Reports come in through the run's report link or its QR code, from an SMS gateway that posts to `/v1/reports/<key>`, or from a program:

```bash
curl https://siaga.example.org/v1/messages \
  -H "Authorization: Bearer <SIAGA_INGEST_TOKEN of .env>" -H 'Content-Type: application/json' \
  -d '{"run_id": "<run= in the address of the console>", "source": "hotline", "external_id": "4711",
       "text": "Two people on the roof of the school in Aluva", "sent_at": "2026-12-27T09:00:00Z"}'
```

A message with the same `source` and `external_id` is stored once, so a program can send it again after an error.

A report that names no town the map knows gets a question back: where are you? The page behind the link asks it in place of the form. By SMS it is the reply to the sender, as `<Response><Message>…</Message></Response>`, which Twilio sends on by itself; another gateway has to do that. The sender's next SMS within half an hour is then the answer, and nobody is asked more than twice in that time. For this the run needs a country, picked when it is started, or the replay of a disaster: without one there is no map to look a place up in. The server keeps the sender's number only as a hash with a key. Whoever knows the link can report, under any number.

Under "Teams in the field" the controls have a link and a QR code for each team. The team opens it on its phone, without a sign-in, and sees what the desk assigns to it. When it takes a job or is done with it, that shows on the cards and on the draft in the console. Each run has links of its own.

A dispatch system can do the same in place of a phone. It asks for a team's list every few seconds and answers for the team:

```bash
curl https://siaga.example.org/v1/teams/<key>          # the key at the end of the team's link
curl https://siaga.example.org/v1/teams/<key>/assignments/<id> \
  -H 'Content-Type: application/json' -d '{"state": "taken"}'     # or "finished"
```

An assignment that is no longer in the list has been taken back by the desk. The answer's fields are in [the API description](../../contracts/openapi.yaml). No dispatch system has been connected yet, so each one needs a small program that copies the list over.

## The model

The published image sorts with a model trained on HumAID, whose licence is non-commercial. [Train one on the desk's own messages](../../ml/README.md#a-model-of-a-desks-own) into this folder's `data`:

```bash
cd ml && uv run siaga-eval desk labels.csv --out ../infra/desk/data
```

Then set `SIAGA_DATA_DIR=/desk` in `.env` and run `docker compose up -d`. The image still contains the published model; the server does not read it any more.

The LLM is off without a key. Its [settings](../../backend/crates/server/README.md#configuration), and all others of the API, can stand in `.env`.

## Look after it

- **Update:** `git pull && docker compose pull && docker compose up -d --build`.
- **Back up:** `docker compose exec -T db pg_dump -U siaga siaga > siaga.sql`, and keep `.env` and `users` with it.
- **How long it keeps messages:** a run and all its messages are deleted 30 days after it began. `SIAGA_RUN_TTL_S` in [`compose.yml`](compose.yml) sets that, in seconds. Phone numbers are masked before anything is stored.
- **Keep the log:** what was decided in a run, by whom and when, and what the agents had proposed stays when the run is deleted, without the words of any message. `curl -u dewi -o log.txt https://siaga.example.org/v1/runs/<run id>/audit` saves it, and `python3 scripts/verify_audit.py log.txt` finds an entry that was changed, moved or taken out. Whoever can write to the database could cut the log off at the end or write all of it anew, so keep copies on another machine: `--earlier copy.txt` compares with one.
- **Remove it with all messages:** `docker compose down -v`.
