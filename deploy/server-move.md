# Moving the radar to a Linux server

Step by step, from renting the server to switching over and back (addendum 9
of the private `PLAN.md`). Placeholders: `radar-server` is the server's ssh name
(a `Host` alias on your laptop and PC), `radar` the service user on the server,
`/opt/job-radar` the checkout there, `<set>` a backup set such as
`2027-01-15T0700Z`. Never write the real address, user name or any secret into
this repository.

PowerShell blocks run on the PC or laptop, `sh` blocks on the server.

## The one rule: never two radars at once

Only one radar may run at any time. Two radars read the same Gmail label, call
the same APIs, report the same postings twice on Telegram and write two
databases that drift apart. A switch (either way) always goes:

1. stop the old side completely (containers *and* scheduled tasks/timers),
2. take the last backup there,
3. restore and start the new side.

What "completely stopped" means:

| Side | Stop | Check |
|---|---|---|
| PC | `Disable-ScheduledTask -TaskName 'Job-Radar wake','Job-Radar agent pickup'`, then `docker compose stop` | `Get-ScheduledTask -TaskName 'Job-Radar*'` shows `Disabled`; `docker compose ps` lists nothing |
| Server | `sudo systemctl disable --now job-radar-agent-pickup.timer job-radar-backup.timer`, then `docker compose stop` | `systemctl list-timers 'job-radar*'` is empty; `docker compose ps` lists nothing |

`restart: unless-stopped` keeps a stopped stack stopped after a reboot, so a
stopped side stays stopped. Do not run `docker compose up` on a stopped side
until the other side is stopped.

## 0. Before renting (you)

- Check the price of CX33 (x86, 4 vCPU, 8 GB, location Germany) and of its
  backups on the provider's own page; the plan's figures come from comparison sites.
- An ssh key on the laptop (and the PC, if it pushes agent lists):
  ```powershell
  ssh-keygen -t ed25519 -C "job-radar"
  ```
- A Tailscale account, Tailscale installed on laptop and PC.
- Decided on 21.12.: Gmail stays in "Testing" (weekly reconnect, step 10); on the trip the agent search runs on the laptop (step 11).

## 1. Rent (you, 12.01.)

In the provider's console: Ubuntu 24.04, CX33, a German location, your public
ssh key added at creation (no root password), backups on. Add a cloud firewall
that allows inbound only TCP 22 for now; it is closed again in step 5.

## 2. Harden the server

Log in once as root with the key:

```powershell
ssh root@<public address from the console>
```

```sh
apt update && apt full-upgrade -y
adduser --gecos "" radar                      # password only for sudo, never for ssh
usermod -aG sudo radar
install -d -m 700 -o radar -g radar ~radar/.ssh
install -m 600 -o radar -g radar /root/.ssh/authorized_keys ~radar/.ssh/
cat > /etc/ssh/sshd_config.d/10-radar.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
sshd -t && systemctl reload ssh
```

In a second window, before closing the first, check that the key login works:

```powershell
ssh radar@<public address>
```

Firewall, automatic security updates and 2 GB swap:

```sh
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow OpenSSH && sudo ufw enable
sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 3. Docker, Node.js and Git

Docker from Docker's own apt repository (docs.docker.com, "Install Docker Engine on Ubuntu"):

```sh
sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update && sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable docker
sudo usermod -aG docker radar                 # log out and in again afterwards
```

Docker publishes ports past ufw. That is safe here because `docker-compose.yml`
binds n8n to `127.0.0.1` and `docker-compose.server.yml` publishes no Postgres port.

Node.js 22 (needed by the npm scripts, the pickup and the backup), from NodeSource:

```sh
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version
```

## 4. Tailscale

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale status                              # note the server's Tailscale name
```

On the laptop and the PC, in `~/.ssh/config` (`C:\Users\<you>\.ssh\config`):

```
Host radar-server
  HostName <Tailscale name of the server>
  User radar
  LocalForward 5678 localhost:5678
```

## 5. Close the public ssh port

Check first that the Tailscale login works:

```powershell
ssh radar-server
```

```sh
sudo ufw allow in on tailscale0 to any port 22 proto tcp
sudo ufw delete allow OpenSSH
sudo ufw status verbose
```

Then delete the TCP 22 rule in the cloud firewall, so nothing is open inbound.
If Tailscale ever fails, the provider's web console still gets you in.

## 6. Repository and private files

```sh
sudo install -d -o radar -g radar /opt/job-radar
git clone https://github.com/jkalden/job-radar.git /opt/job-radar
```

The public repository carries the same commits as the private one. If the
private one is ahead, push first (with okay) or clone it with a read-only deploy key.

From the PC, in the project folder:

```powershell
scp .env radar-server:/opt/job-radar/.env
scp PLAN.md radar-server:/opt/job-radar/PLAN.md
scp config/criteria.json config/profile.json radar-server:/opt/job-radar/config/
scp -r config/application radar-server:/opt/job-radar/config/   # CV, letters, letterhead; without it no drafts
scp -r models radar-server:/opt/job-radar/
scp -r data/private radar-server:/opt/job-radar/data/
scp -r private radar-server:/opt/job-radar/
```

On the server: Unix line endings for `.env`, only the owner may read it, and the
server override for every `docker compose` command:

```sh
cd /opt/job-radar
sed -i 's/\r$//' .env && chmod 600 .env
echo 'COMPOSE_FILE=docker-compose.yml:docker-compose.server.yml' >> .env
docker compose config --quiet && docker compose pull && docker compose build embedder
```

`.env` holds `N8N_ENCRYPTION_KEY`; without the same key the restored n8n
cannot read its credentials. The n8n volume itself is not moved: it holds only
event logs and binary data of old executions.

## 7. Trial run with workflows off (12. to 14.01.)

On the PC (the radar keeps running there):

```powershell
npm run backup
scp -r backups/<set> radar-server:/opt/job-radar/backups/
```

On the server: restore, switch every workflow off, then start everything.

```sh
cd /opt/job-radar
docker compose up -d postgres
npm run restore -- backups/<set>
docker compose run --rm --no-deps n8n unpublish:workflow --all
docker compose up -d
docker compose ps && docker stats --no-stream
```

From the laptop, `ssh radar-server` opens the tunnel; n8n is then at
<http://localhost:5678>. Check:

- Credentials open without an error (same encryption key).
- Run workflow `10` (career pages) once by hand and watch `docker stats`: peak
  memory of n8n, and whether career sites refuse a data-centre address.
- Run `12` (alert mails) once by hand: Gmail works from the server.
- Do not start `03` or `06` by hand: they send to Telegram.

Afterwards throw the trial away (this deletes only the server's volumes):

```sh
docker compose down -v
```

## 8. Switch over (15.01.)

On the PC:

```powershell
Disable-ScheduledTask -TaskName 'Job-Radar wake','Job-Radar agent pickup'
docker compose stop n8n n8n-runner
npm run backup
docker compose stop
scp -r backups/<set> radar-server:/opt/job-radar/backups/
```

With n8n stopped the backup is exact, and the restore's fingerprint check must pass.
Also stop the agent search's own schedule on the PC if it should not run any more.

On the server:

```sh
cd /opt/job-radar
docker compose down -v                        # only if the trial is still there
docker compose up -d postgres
npm run restore -- backups/<set>
docker compose up -d
sudo cp deploy/systemd/job-radar-* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now job-radar-agent-pickup.timer job-radar-backup.timer
systemctl list-timers 'job-radar*'
```

The workflows are published as they were on the PC; n8n catches up missed
fetches by itself. Then:

- Reconnect Gmail in n8n (tunnel open, Credentials, Gmail, reconnect); see step 10.
- Watch one round: `docker compose logs -f n8n`, `docker stats`, the round's rows in `runs`
  (`docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$RADAR_DB_NAME"'`),
  the instant report on Telegram.
- Take a first backup by hand: `npm run backup -- --keep 14`.

Copy a backup set to the laptop now and then; the provider's server backups cover the rest:

```powershell
scp -r radar-server:/opt/job-radar/backups/<set> backups/
```

## 9. Way back to the PC

On the server:

```sh
sudo systemctl disable --now job-radar-agent-pickup.timer job-radar-backup.timer
docker compose stop n8n n8n-runner
npm run backup
docker compose stop
```

On the PC: copy the set, then restore into a new Postgres volume. The PC's old
volume holds the state of switch-over day, which the set of that day also holds.

```powershell
scp -r radar-server:/opt/job-radar/backups/<set> backups/
docker compose down
docker volume rm job-radar_db_data
docker compose up -d postgres
npm run restore -- backups/<set>
docker compose up -d
Enable-ScheduledTask -TaskName 'Job-Radar wake','Job-Radar agent pickup'
```

Reconnect Gmail on the PC if n8n reports it.

## 10. Weekly: reconnect Gmail

The Google app stays in "Testing", so its refresh token ends 7 days after each
connect. The morning digest reminds you the day before and on the day it
expires, with the time. Reconnect then, and once more right before departure.

**How to tell it has expired:**

- Telegram error report from `99` for `12 Fetch Alert Mails` (once a day), with
  the error "The credential "Google account" needs to be reconnected."
- The morning digest lists "Alert-Mails" as failed with
  "Gmail-Zugang abgelaufen: in n8n bei „Google account“ auf „Connect my account“ klicken …".
- In n8n, the executions of `12` fail; no alert postings come in any more.

**The weekly step,** from the laptop (Tailscale on, ssh key present):

1. Open the tunnel and leave the window open:
   ```powershell
   ssh radar-server
   ```
2. In the browser open <http://localhost:5678>, sign in to n8n.
3. Overview, Credentials, open "Google account", click "Connect my account".
4. Choose the Google account that has the `Job-Radar` label. Google warns that
   the app is not verified: "Advanced", then continue to the app; allow read access.
5. n8n shows "Account connected". Close the credential.
6. Report and check: open workflow `12 Fetch Alert Mails` and run it once by hand
   ("Execute workflow", trigger "Gmail reconnected"). This stores the time of the
   reconnect, from which the next reminder counts, and reads the mails; it must
   end without an error. Without this step the digest cannot know about an early
   reconnect: it says once that the time is unknown. Never run `12` by hand
   without a reconnect, or the reminder comes too late.
7. Close the ssh window, which closes the tunnel.

The OAuth redirect goes to `localhost:5678`, which the tunnel forwards to the
server; that is why the step works only through the tunnel.

## 11. Agent lists from the laptop

On the trip the agent search runs on the laptop. `scripts/agent-push.ps1` copies
each new or changed list to the server, where the hourly timer imports it. It is
self-contained: it needs only Windows' OpenSSH client (`ssh`, `scp`), the ssh key
and Tailscale; no repository, Node.js, Docker or PC.

Set up once on the laptop (`C:\job-radar-push` is an example folder):

```powershell
New-Item -ItemType Directory -Force C:\job-radar-push\agent-search
Copy-Item <repository>\scripts\agent-push.ps1 C:\job-radar-push\   # or download it from the repository on GitHub
Unblock-File C:\job-radar-push\agent-push.ps1
[Environment]::SetEnvironmentVariable('RADAR_SSH_HOST', 'radar-server', 'User')
C:\job-radar-push\agent-push.ps1 -SelfTest
```

`Unblock-File` is only needed when the file came from a download. `radar-server`
is the `Host` alias from step 4, so the laptop needs that `~/.ssh/config` entry.

The agent search writes its list (`<YYYY-MM-DD>.csv`) into
`C:\job-radar-push\agent-search` and then runs:

```powershell
C:\job-radar-push\agent-push.ps1 -Folder C:\job-radar-push\agent-search
```

A list that could not be pushed (laptop offline) goes with the next call; the
marker `.pushed.json` in the folder remembers what is on the server. On the PC
the script works the same, with the repository's `data\private\agent-search` as
default folder.

## Can only be checked on the server

- Memory of a real round within the limits (n8n 3 GB heap, 4 GB container), above all the career-page run.
- Whether career sites or job APIs refuse requests from a data-centre address.
- The systemd timers firing on time, the nightly backup and its retention over 14 nights.
- Gmail reconnect through the tunnel, and the job list through the tunnel.
- `agent-push.ps1` against the real server (`ssh` and `scp`; its self-test covers only the selection).
- Restore duration on the server's disk and CPU.
