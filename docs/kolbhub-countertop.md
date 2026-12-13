# KolbHub Countertop

KolbHub Countertop tracks the MIT-licensed [Countertop v0.8.3 release](https://github.com/kizit/countertop/releases/tag/v0.8.3), commit `d4d2655ef60e4e0e29a3142a98a7b3d014aaee2c`. Keep the `upstream` and `origin` remotes separate. Preserve the upstream license and use the custom image tag when operating this fork.

## Start on Linux

Create a private data directory and separate access-code directory as the user who owns the Compose project. Copy `.env.example` to `.env`. Use a specific LAN interface address for household access or keep `127.0.0.1` behind a private HTTPS proxy. Set the container user IDs to the owner of both directories. Leave the Docker port off any router forwarding and public proxy.

```sh
install -d -m 0700 work .countertop-secrets
umask 077
test -e .countertop-secrets/admin-code || python3 -c 'import secrets; print(f"{secrets.randbelow(10**8):08d}")' > .countertop-secrets/admin-code
test -e .countertop-secrets/display-code || python3 -c 'import secrets; print(f"{secrets.randbelow(10**6):06d}")' > .countertop-secrets/display-code
test -e .countertop-secrets/session-key || openssl rand -hex 32 > .countertop-secrets/session-key
test -e .countertop-secrets/camera-event-token || openssl rand -hex 24 > .countertop-secrets/camera-event-token
docker compose config --quiet
docker compose build dashboard
docker compose up -d --wait dashboard
docker compose ps
```

Open `/control` with the eight-digit Controls PIN. On the Echo Show, open `/dash` in Silk and tap the six-digit display PIN on the page's number pad, then tap once for the existing full-screen behavior. Include any leading zeros. The display remembers its access for 90 days. The Controls session lasts 12 hours. PIN sessions use the separate private `session-key` file. Replacing a PIN prompts that role to sign in again. Enable `COUNTERTOP_SECURE_COOKIES=1` on a private HTTPS proxy that preserves the browser's Host header. A direct HTTP connection depends on the privacy of the household LAN. Keep the PINs, session key, Meals keys, and Home Assistant tokens private.

The app uses one unprivileged container, read-only application files and its own writable data directory. `/healthz` checks the server process. Controls → Status shows the separate feed and dashboard checks. The application can start with any feed offline.

## Set up the household

- Import [the sample household layout](kolbhub-household.countertop) in **Controls → Library → Import a file**. It uses the regular Countertop pages and tiles. Change the sample in the layout editor to suit the screen.
- In **Setup → Recipes**, choose **KolbHub Meals**, give the source a name, enter the exact origin in `COUNTERTOP_TRUSTED_MEALS_ORIGINS`, and paste the dedicated integration credential. Test the connection. Select the source in the dinner, weekly, next-dinner and ingredients tiles. Enable the meal calendar and choose its color in the same source. TheMealDB and Spoonacular remain selectable.
- A Meals app running in Docker can use the optional `docker/compose.meals.yaml` override supplied to `docker compose -f compose.yaml -f docker/compose.meals.yaml`. Use an existing private, internal Docker network and give the Meals app a unique alias on it. Set the trusted origin to `http://<that-alias>:8000`. Keep `MEALS_COUNTERTOP_TOKEN_FILE`, `MEALS_COUNTERTOP_HOUSEHOLD_ID`, and `MEALS_COUNTERTOP_INTERNAL_HOST` in the Meals deployment. Configure a single household. The Countertop integration reads approved plans and their recipe versions.
- In **Setup → Sports teams**, choose a league, search ESPN and choose the stable team entry. Toggle calendar visibility per team. Add a Team, Live scoreboard or Upcoming games tile. Times come from ESPN and show in the display's local time.
- In **Setup → Home Assistant**, add a server-side access token. Under **Home Assistant cameras**, choose that connection and enter the exact approved snapshot camera entity. Enter a Home Assistant `event` entity to follow doorbell events while Countertop is open, or use the authenticated automation below. Add a Home Assistant camera tile for manual viewing. Turn on interruption during cooking and night mode separately if needed. Snapshot availability and freshness depend on the camera provider.
- In **Setup → Dashboard modes**, add rules and choose existing pages. Time windows use the server's `TZ`, initially `America/Phoenix`. Weekday filters apply to the day a window starts, including windows that continue after midnight. Game and Home Assistant rules take precedence over schedules. The display's mode button can hold a selected page and resume automatic switching. Cooking and camera overlays preserve the underlying page.

## Home Assistant automation example

The direct event-entity option can be used on its own. To use an explicit automation, leave the event-entity option empty and set a camera key in Controls. Install these examples under your own Home Assistant configuration and substitute the placeholder values. Store the full `Bearer` header in `secrets.yaml`.

```yaml
rest_command:
  countertop_camera_event:
    url: "https://countertop.example.invalid/camera/event"
    method: POST
    content_type: application/json
    headers:
      authorization: !secret countertop_camera_authorization
    payload: '{{ {"key": "front-door-example", "event_id": event_id} | to_json }}'
```

```yaml
alias: Countertop doorbell display
triggers:
  - trigger: state
    entity_id: event.example_doorbell
actions:
  - action: rest_command.countertop_camera_event
    data:
      event_id: "{{ trigger.to_state.state }}"
mode: queued
max: 3
```

## Update, back up and roll back

From the same Compose project and with the same environment and override files, record `docker compose images`, `docker compose ps`, the current custom release and the current upstream commit. Fetch both remotes. Merge a reviewed upstream tag in a separate branch and rerun server, browser and Docker tests before activating it. Keep the prior image tag locally.

```sh
git fetch upstream --tags
python3 -m unittest discover -s tests
node tests/check-js.js
node tests/cooking-check.js
docker compose build dashboard
python3 docker/kolbhub-smoke-test.py "kolbhub-countertop:YOUR_NEW_TAG"
docker compose up -d --no-deps --wait dashboard
```

Back up the data directory, access-code directory, private Compose environment and any override configuration into a private timestamped archive. Stop only `dashboard` while copying if you need a consistent snapshot of all settings and tile data. Verify the archive can be listed and save its SHA-256. Restart the dashboard and verify `/healthz` and Controls. To restore, stop `dashboard`, move current data aside, restore the private copy with the same owner and mode, then start and verify it. To roll back application code, set the previous `COUNTERTOP_RELEASE` and run `docker compose up -d --no-build --wait dashboard`. Recover data from the corresponding backup if the newer release migrated it.

If one feed fails, use **Controls → Status**, test the affected source in Setup, and check private network reachability from the container. For a camera, verify permission to its snapshot and that the event changes in Home Assistant when the doorbell rings. For Meals, verify the token, exact internal origin, and approved status. Review the log locally before sharing it. A successful process health check covers only the app itself.

## Echo Show acceptance

Open `/dash` in Silk, pair the display once and start full screen. Switch pages by swiping, open a scheduled dinner, check ingredients and advance to a step. Start an Alexa voice timer, return to Silk, and ring the doorbell. Check that the picture clears and the same step returns. Repeat over a Wi-Fi interruption and a container restart. Play and stop music using Alexa, then confirm the dashboard can return. Record how Silk behaves after an Echo reboot. Hardware brightness, audio interruption and automatic reopening depend on the device. The current camera overlay uses authenticated snapshots.
